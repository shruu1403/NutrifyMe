import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { GeneratePlanButton } from "@/components/targets/generate-plan-button";
import {
  CALORIE_FLOORS,
  applyGoalAdjustment,
  calculateBmi,
  calculateTargets,
  calculateTdee,
  type ActivityLevel,
  type Gender,
  type Goal,
} from "@/lib/nutrition/targets";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata = { title: "Your targets — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

const GOAL_LABEL: Record<Goal, string> = {
  lose_weight: "lose weight steadily",
  gain_muscle: "build muscle",
  maintain: "maintain your weight",
};

export default async function TargetsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "name, age, gender, height_cm, weight_kg, goal, activity_level, target_calories, target_protein_g, target_carbs_g, target_fat_g, target_fibre_g, onboarding_done"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.onboarding_done) redirect("/onboarding");

  // Stored targets are the source of truth; recalculate only as a fallback
  // (and to show the BMR/TDEE story behind them).
  const inputs = {
    age: profile.age as number,
    gender: profile.gender as Gender,
    height_cm: profile.height_cm as number,
    weight_kg: profile.weight_kg as number,
    activity_level: profile.activity_level as ActivityLevel,
    goal: profile.goal as Goal,
  };
  const recalc = calculateTargets(inputs);
  const calories = profile.target_calories ?? recalc.calories;
  const protein = profile.target_protein_g ?? recalc.protein_g;
  const carbs = profile.target_carbs_g ?? recalc.carbs_g;
  const fat = profile.target_fat_g ?? recalc.fat_g;
  const fibre = profile.target_fibre_g ?? recalc.fibre_g;

  const bmi = calculateBmi(inputs.weight_kg, inputs.height_cm);
  const tdee = calculateTdee(recalc.bmr, inputs.activity_level);
  const adjusted = applyGoalAdjustment(tdee, inputs.goal);
  const floor = CALORIE_FLOORS[inputs.gender];
  const floorApplied = adjusted < floor;

  const macroCards = [
    {
      title: "Calories",
      emoji: "🔥",
      accent: "border-tomato/50",
      value: `${calories}`,
      unit: "kcal / day",
      note: floorApplied
        ? `Your safe minimum is ${floor} kcal, so we raised the target to it.`
        : `Based on your goal to ${GOAL_LABEL[inputs.goal]}.`,
    },
    {
      title: "Protein",
      emoji: "💪",
      accent: "border-teal/50",
      value: `${protein}`,
      unit: "g / day",
      note: inputs.goal === "lose_weight"
        ? "Higher protein (1.6 g per kg) protects muscle while you lose fat."
        : inputs.goal === "gain_muscle"
          ? "1.8 g per kg of body weight to support muscle gain."
          : "1.2 g per kg of body weight to keep everything running.",
    },
    {
      title: "Carbs",
      emoji: "🍚",
      accent: "border-mustard/70",
      value: `${carbs}`,
      unit: "g / day",
      note: "Whatever calories remain after protein and fat — mostly roti, rice, dal and fruit.",
    },
    {
      title: "Fat",
      emoji: "🥜",
      accent: "border-magenta/40",
      value: `${fat}`,
      unit: "g / day",
      note: "About 25% of your calories — ghee, oil, nuts and dairy all count.",
    },
    {
      title: "Fibre",
      emoji: "🥬",
      accent: "border-teal/50",
      value: `${fibre}`,
      unit: "g / day",
      note: "14 g per 1,000 kcal — vegetables, dals, whole grains and fruit will get you there.",
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="🎯"
        title={profile.name ? `Your targets, ${profile.name}` : "Your targets"}
        description="Calculated from your profile — no guesswork, no AI in the math."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {macroCards.map((card, index) => (
          <Card
            key={card.title}
            className={`${card.accent} ${index === 0 ? "col-span-2 sm:col-span-1" : ""}`}
          >
            <CardHeader className="pb-1">
              <CardTitle className="flex items-center gap-1.5 text-sm font-bold text-muted-foreground">
                <span className="text-base" aria-hidden="true">
                  {card.emoji}
                </span>
                {card.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              <div className="flex items-baseline gap-1.5">
                <span className="font-heading text-3xl font-extrabold tracking-tight tabular-nums">
                  {card.value}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">{card.unit}</span>
              </div>
              <p className="text-xs leading-snug text-muted-foreground">{card.note}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>How we calculated this</CardTitle>
          <CardDescription>Plain language, step by step:</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <ol className="list-decimal space-y-2 pl-5 marker:font-bold marker:text-primary">
            <li>
              <strong>Resting burn (BMR):</strong> your body burns about{" "}
              <strong>{recalc.bmr} kcal</strong> a day even at complete rest, from the
              Mifflin-St Jeor formula (your age, gender, height and weight). Your BMI is{" "}
              {bmi.toFixed(1)}.
            </li>
            <li>
              <strong>Daily burn (TDEE):</strong> your {inputs.activity_level} lifestyle
              multiplies that by{" "}
              {inputs.activity_level === "sedentary"
                ? "1.2"
                : inputs.activity_level === "light"
                  ? "1.375"
                  : inputs.activity_level === "moderate"
                    ? "1.55"
                    : "1.725"}{" "}
              → about <strong>{recalc.tdee} kcal</strong>.
            </li>
            <li>
              <strong>Goal adjustment:</strong> to {GOAL_LABEL[inputs.goal]}, we set your
              daily target to <strong>{calories} kcal</strong>
              {inputs.goal === "lose_weight"
                ? " (85% of your daily burn)"
                : inputs.goal === "gain_muscle"
                  ? " (110% of your daily burn)"
                  : " (your full daily burn)"}
              {floorApplied
                ? `, raised to the ${floor} kcal safe minimum for ${inputs.gender === "male" ? "men" : "women and others"}.`
                : "."}
            </li>
            <li>
              Protein, fat and carbs follow standard nutrition ratios, and fibre is 14 g
              per 1,000 kcal.
            </li>
          </ol>
        </CardContent>
      </Card>

      <div className="flex flex-col items-center gap-2 py-2">
        <GeneratePlanButton />
      </div>

      <p className="text-center text-xs text-muted-foreground">
        NutrifyMe gives general food guidance, not medical advice.
      </p>
    </div>
  );
}
