import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatMealTime, fromISODate, toISODate } from "@/lib/dates";
import { SLOT_LABELS, slotsForMealsPerDay, type MealSlot } from "@/lib/ai/schemas";
import {
  sumNutrients,
  type PlanItemNutrients,
} from "@/lib/nutrition/totals";
import { PageHeader } from "@/components/app/page-header";
import { PlanView, type PlanDayView, type PlanMealView } from "@/components/plan/plan-view";
import { GeneratePlanButton } from "@/components/targets/generate-plan-button";
import { EmptyState } from "@/components/ui/empty-state";

export const metadata = { title: "Your plan — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

interface MealRow {
  id: string;
  plan_date: string;
  slot: MealSlot;
  meal_time: string | null;
  position: number | null;
  note: string | null;
  status: string;
  items: PlanItemNutrients[];
}

export default async function PlanPage() {
  // "Today" is the user's local calendar date — only after a dynamic request.
  await connection();
  const today = toISODate(new Date());

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [{ data: profile }, { data: mealRows }] = await Promise.all([
    supabase
      .from("profiles")
      .select("onboarding_done, target_calories, target_protein_g, meals_per_day")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("plan_meals")
      .select("id, plan_date, slot, meal_time, position, note, status, items")
      .eq("user_id", user.id)
      .gte("plan_date", today)
      .lte("plan_date", addDays(today, 6))
      .order("plan_date", { ascending: true })
      .order("meal_time", { ascending: true, nullsFirst: false }),
  ]);

  if (!profile?.onboarding_done) redirect("/onboarding");

  const targets = {
    calories: profile.target_calories ?? 0,
    proteinG: profile.target_protein_g ?? 0,
  };

  const meals = (mealRows ?? []) as unknown as MealRow[];

  if (meals.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader
          emoji="🗓️"
          title="Your plan"
          description="A week of Indian meals, ready to tweak."
        />
        <EmptyState
          emoji="🍛"
          title="No plan yet"
          description="Generate your personalised 7-day Indian meal plan — it takes about 15 seconds."
          action={<GeneratePlanButton />}
        />
      </div>
    );
  }

  // Group meals into days and compute all totals in code from the items.
  const byDate = new Map<string, MealRow[]>();
  for (const meal of meals) {
    const list = byDate.get(meal.plan_date) ?? [];
    list.push(meal);
    byDate.set(meal.plan_date, list);
  }

  const days: PlanDayView[] = [];
  for (let index = 0; index < 7; index++) {
    const date = addDays(today, index);
    const dayMeals = byDate.get(date) ?? [];
    // Keep empty days too: meals can be dragged or moved into them (Day 4).

    const mealViews: PlanMealView[] = dayMeals.map((meal) => {
      const totals = sumNutrients(meal.items ?? []);
      return {
        id: meal.id,
        planDate: meal.plan_date,
        slot: meal.slot,
        slotLabel: SLOT_LABELS[meal.slot] ?? meal.slot,
        mealTime: formatMealTime(meal.meal_time),
        mealTimeRaw: meal.meal_time ? meal.meal_time.slice(0, 5) : null,
        position: meal.position ?? 0,
        note: meal.note,
        status: meal.status,
        items: (meal.items ?? []).map((item) => ({
          food_id: item.food_id,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          calories: item.calories,
          protein_g: item.protein_g,
          carbs_g: item.carbs_g,
          fat_g: item.fat_g,
          fibre_g: item.fibre_g,
        })),
        calories: totals.calories,
        proteinG: totals.protein_g,
        carbsG: totals.carbs_g,
        fatG: totals.fat_g,
      };
    });

    days.push({
      date,
      label: index === 0 ? "Today" : fromISODate(date).toLocaleDateString("en-IN", { weekday: "short" }),
      fullLabel: fromISODate(date).toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "short",
      }),
      isToday: index === 0,
      meals: mealViews,
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="🗓️"
        title="Your plan"
        description="A week of Indian meals, ready to tweak."
      />
      <PlanView
        days={days}
        targets={targets}
        slots={slotsForMealsPerDay((profile as { meals_per_day?: number | null }).meals_per_day ?? 3)}
      />
    </div>
  );
}
