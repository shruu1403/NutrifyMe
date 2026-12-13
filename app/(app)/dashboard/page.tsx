import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  CameraIcon,
  MessageCircleIcon,
  PenLineIcon,
  SparklesIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatMealTime, fromISODate, toISODate } from "@/lib/dates";
import { SLOT_LABELS, type MealSlot } from "@/lib/ai/schemas";
import {
  sumNutrients,
  type NutrientTotals,
  type PlanItemNutrients,
} from "@/lib/nutrition/totals";
import { CalorieRing } from "@/components/dashboard/calorie-ring";
import { MealActions } from "@/components/dashboard/meal-actions";
import { WeekChart } from "@/components/dashboard/week-chart";
import { GeneratePlanButton } from "@/components/targets/generate-plan-button";
import { ConfettiBurst } from "@/components/festive/confetti";
import { Reveal } from "@/components/motion/reveal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { slotMeta } from "@/lib/ui/slots";

export const metadata = { title: "Dashboard" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

interface MealRow {
  id: string;
  plan_date: string;
  slot: MealSlot;
  meal_time: string | null;
  note: string | null;
  status: string;
  items: PlanItemNutrients[];
}

interface LogRow {
  id: string;
  slot: string;
  source: string;
  total_calories: number | null;
  total_protein_g: number | null;
  total_carbs_g: number | null;
  total_fat_g: number | null;
  items: PlanItemNutrients[] | null;
}

const STATUS_BADGE: Record<
  string,
  { label: string; variant: "secondary" | "success" | "outline" }
> = {
  planned: { label: "Planned", variant: "secondary" },
  eaten: { label: "Eaten", variant: "success" },
  skipped: { label: "Skipped", variant: "outline" },
};

/** Consumed today from food_logs (Day 3 fills this in); totals fall back to items. */
function consumedFromLogs(logs: LogRow[]): NutrientTotals {
  const totals = logs.map((log) => ({
    calories: log.total_calories ?? sumNutrients(log.items ?? []).calories,
    protein_g: log.total_protein_g ?? sumNutrients(log.items ?? []).protein_g,
    carbs_g: log.total_carbs_g ?? sumNutrients(log.items ?? []).carbs_g,
    fat_g: log.total_fat_g ?? sumNutrients(log.items ?? []).fat_g,
    fibre_g: sumNutrients(log.items ?? []).fibre_g,
  }));
  return {
    calories: Math.round(totals.reduce((sum, t) => sum + t.calories, 0)),
    protein_g: Math.round(totals.reduce((sum, t) => sum + t.protein_g, 0)),
    carbs_g: Math.round(totals.reduce((sum, t) => sum + t.carbs_g, 0)),
    fat_g: Math.round(totals.reduce((sum, t) => sum + t.fat_g, 0)),
    fibre_g: Math.round(totals.reduce((sum, t) => sum + t.fibre_g, 0)),
  };
}

export default async function DashboardPage() {
  // "Today" is the user's local calendar date — computed only after this page
  // is known to be a dynamic request, never during prerendering.
  await connection();
  const now = new Date();
  const today = toISODate(now);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "name, onboarding_done, target_calories, target_protein_g, target_carbs_g, target_fat_g"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (!profile?.onboarding_done) redirect("/onboarding");

  const targets = {
    calories: profile.target_calories ?? 0,
    protein_g: profile.target_protein_g ?? 0,
    carbs_g: profile.target_carbs_g ?? 0,
    fat_g: profile.target_fat_g ?? 0,
  };

  const weekEnd = addDays(today, 6);
  const [{ data: weekRows }, { data: todayMealRows }, { data: logRows }] = await Promise.all([
    supabase
      .from("plan_meals")
      .select("id, plan_date, slot, meal_time, note, status, items")
      .eq("user_id", user.id)
      .gte("plan_date", today)
      .lte("plan_date", weekEnd),
    supabase
      .from("plan_meals")
      .select("id, plan_date, slot, meal_time, note, status, items")
      .eq("user_id", user.id)
      .eq("plan_date", today)
      .order("meal_time", { ascending: true, nullsFirst: false }),
    supabase
      .from("food_logs")
      .select(
        "id, slot, source, total_calories, total_protein_g, total_carbs_g, total_fat_g, items"
      )
      .eq("user_id", user.id)
      .eq("log_date", today)
      .order("logged_at", { ascending: true }),
  ]);

  const weekMeals = (weekRows ?? []) as unknown as MealRow[];
  const todayMeals = (todayMealRows ?? []) as unknown as MealRow[];
  const todayLogs = (logRows ?? []) as unknown as LogRow[];
  const consumed = consumedFromLogs(todayLogs);

  const greeting =
    now.getHours() < 12 ? "Good morning" : now.getHours() < 17 ? "Good afternoon" : "Good evening";

  // Chart: one bar per day for the next 7 days (0 when nothing is planned).
  const caloriesByDate = new Map<string, number>();
  for (const meal of weekMeals) {
    const items = meal.items ?? [];
    caloriesByDate.set(
      meal.plan_date,
      (caloriesByDate.get(meal.plan_date) ?? 0) + sumNutrients(items).calories
    );
  }
  const chartData = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(today, index);
    return {
      label:
        index === 0
          ? "Today"
          : fromISODate(date).toLocaleDateString("en-IN", { weekday: "short" }),
      calories: caloriesByDate.get(date) ?? 0,
      isToday: index === 0,
    };
  });

  const hasPlan = weekMeals.length > 0;

  const macroBars = [
    {
      label: "Protein",
      consumed: consumed.protein_g,
      target: targets.protein_g,
      color: "bg-teal",
    },
    {
      label: "Carbs",
      consumed: consumed.carbs_g,
      target: targets.carbs_g,
      color: "bg-mustard",
    },
    {
      label: "Fat",
      consumed: consumed.fat_g,
      target: targets.fat_g,
      color: "bg-magenta",
    },
  ];

  const nearTarget =
    targets.calories > 0 &&
    consumed.calories > 0 &&
    Math.abs(consumed.calories - targets.calories) / targets.calories <= 0.1;

  return (
    <div className="flex flex-col gap-6">
      <ConfettiBurst show={nearTarget} />

      <Reveal>
        <div className="festive-panel flex flex-col gap-3 rounded-2xl border-2 border-foreground bg-linear-to-br from-secondary/25 via-card to-primary/10 p-5 shadow-[4px_4px_0_0_var(--foreground)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-primary uppercase">
                <SparklesIcon className="size-3.5" aria-hidden="true" />
                Namaste
              </p>
              <h1 className="font-heading text-2xl leading-tight font-extrabold text-foreground sm:text-3xl">
                {greeting}
                {(profile as { name?: string | null }).name
                  ? `, ${(profile as { name: string }).name}`
                  : ""}
              </h1>
            </div>
            <span className="rounded-full border-2 border-foreground/20 bg-card/80 px-3 py-1.5 text-xs font-semibold text-foreground">
              {now.toLocaleDateString("en-IN", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </span>
          </div>
          <p className="text-sm font-medium text-muted-foreground">
            {consumed.calories === 0
              ? "Nothing logged yet — your plan is below. Let's get the day started."
              : `${consumed.calories} kcal logged so far. Keep the plate colourful.`}
          </p>
        </div>
      </Reveal>

      {/* Today: consumed vs target */}
      <Reveal delay={0.04}>
        <Card>
          <CardHeader>
            <CardTitle>Today&apos;s fuel</CardTitle>
            <CardDescription>
              Your calories and macros against today&apos;s targets.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6 sm:flex-row sm:items-center">
            <CalorieRing consumed={consumed.calories} target={targets.calories} />
            <div className="flex w-full flex-col gap-4">
              {macroBars.map((macro) => (
                <div key={macro.label} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between text-sm font-semibold">
                    <span className="flex items-center gap-2">
                      <span
                        className={`size-2.5 rounded-full ${macro.color}`}
                        aria-hidden="true"
                      />
                      {macro.label}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {macro.consumed} / {macro.target} g
                    </span>
                  </div>
                  <Progress
                    value={
                      macro.target > 0 ? Math.min((macro.consumed / macro.target) * 100, 100) : 0
                    }
                    indicatorClassName={macro.color}
                    aria-label={`${macro.label} consumed vs target`}
                  />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </Reveal>

      {!hasPlan ? (
        <Reveal delay={0.06}>
          <EmptyState
            emoji="🍛"
            title="No plan yet"
            description="Generate your personalised 7-day Indian meal plan — it takes about 15 seconds."
            action={<GeneratePlanButton />}
          />
        </Reveal>
      ) : (
        <>
          {/* Today's meals */}
          <section className="flex flex-col gap-3" aria-label="Today's meals">
            <h2 className="font-heading text-sm font-bold tracking-wide text-muted-foreground uppercase">
              Today&apos;s meals
            </h2>
            {todayMeals.length === 0 ? (
              <EmptyState
                emoji="🥘"
                title="No meals planned for today"
                description="Open your week plan and add something tasty to today."
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href="/plan">See your week plan</Link>
                  </Button>
                }
              />
            ) : (
              todayMeals.map((meal, index) => {
                const totals = sumNutrients(meal.items ?? []);
                const status = STATUS_BADGE[meal.status] ?? STATUS_BADGE.planned;
                const meta = slotMeta(meal.slot);
                return (
                  <Reveal key={meal.id} delay={index * 0.05}>
                    <Card className="overflow-hidden">
                      <CardContent className="flex flex-col gap-2.5 py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="grid size-10 shrink-0 place-items-center rounded-xl border-2 border-foreground/15 bg-secondary/30 text-xl"
                              aria-hidden="true"
                            >
                              {meta.emoji}
                            </span>
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-xs font-bold ${meta.chip}`}
                              >
                                {SLOT_LABELS[meal.slot] ?? meal.slot}
                              </span>
                              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
                                {formatMealTime(meal.meal_time)}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {meal.status === "planned" && <MealActions mealId={meal.id} />}
                            <Badge variant={status.variant}>{status.label}</Badge>
                          </div>
                        </div>
                        <ul className="flex flex-col gap-0.5">
                          {(meal.items ?? []).map((item) => (
                            <li
                              key={`${item.food_id}-${item.quantity}`}
                              className="flex items-baseline gap-1.5 text-sm"
                            >
                              <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                              <span>
                                <span className="font-semibold">
                                  {item.quantity} {item.unit}
                                </span>
                                <span className="text-muted-foreground"> — {item.name}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                        <p className="flex flex-wrap gap-x-2 text-xs font-medium text-muted-foreground tabular-nums">
                          <span className="font-semibold text-foreground">{totals.calories} kcal</span>
                          <span>P {totals.protein_g} g</span>
                          <span>C {totals.carbs_g} g</span>
                          <span>F {totals.fat_g} g</span>
                        </p>
                        {meal.note && (
                          <p className="rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs italic text-muted-foreground">
                            {meal.note}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </Reveal>
                );
              })
            )}
          </section>

          {/* Logged today (real consumed logs, Day 3) */}
          <section className="flex flex-col gap-3" aria-label="Logged today">
            <h2 className="font-heading text-sm font-bold tracking-wide text-muted-foreground uppercase">
              Logged today
            </h2>
            {todayLogs.length === 0 ? (
              <EmptyState
                emoji="📸"
                title="Nothing logged yet"
                description="Snap your plate or type what you ate to fill your rings."
                action={
                  <Button asChild size="sm">
                    <Link href="/log">
                      <CameraIcon data-icon="inline-start" aria-hidden="true" />
                      Snap your plate
                    </Link>
                  </Button>
                }
              />
            ) : (
              todayLogs.map((log, index) => {
                const meta = slotMeta(log.slot);
                return (
                  <Reveal key={log.id} delay={index * 0.05}>
                    <Card>
                      <CardContent className="flex items-start justify-between gap-3 py-3">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span
                            className="grid size-9 shrink-0 place-items-center rounded-lg border-2 border-foreground/15 bg-secondary/25 text-lg"
                            aria-hidden="true"
                          >
                            {meta.emoji}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="text-sm font-bold">
                                {SLOT_LABELS[log.slot as MealSlot] ?? log.slot}
                              </span>
                              <Badge variant="outline" className="h-5 px-2 text-[11px]">
                                {log.source === "photo"
                                  ? "Snap"
                                  : log.source === "text"
                                    ? "Typed"
                                    : "Manual"}
                              </Badge>
                            </div>
                            <p className="truncate text-sm text-muted-foreground">
                              {(log.items ?? [])
                                .map((item) => `${item.quantity} ${item.unit} ${item.name}`)
                                .join(", ")}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-lg bg-muted px-2 py-1 text-sm font-bold tabular-nums">
                          {Math.round(log.total_calories ?? 0)} kcal
                        </span>
                      </CardContent>
                    </Card>
                  </Reveal>
                );
              })
            )}
          </section>

          {/* Week chart */}
          <Reveal delay={0.08}>
            <Card>
              <CardHeader>
                <CardTitle>Next 7 days</CardTitle>
                <CardDescription>
                  Planned calories per day — the dashed magenta line is your{" "}
                  {targets.calories} kcal target.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <WeekChart data={chartData} target={targets.calories} />
              </CardContent>
            </Card>
          </Reveal>
        </>
      )}

      {/* Quick actions */}
      <section className="flex flex-col gap-3" aria-label="Quick actions">
        <h2 className="font-heading text-sm font-bold tracking-wide text-muted-foreground uppercase">
          Quick actions
        </h2>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Button asChild variant="default">
            <Link href="/log">
              <CameraIcon data-icon="inline-start" aria-hidden="true" />
              Snap my plate
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/log?type=text">
              <PenLineIcon data-icon="inline-start" aria-hidden="true" />
              Type what I ate
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/coach">
              <MessageCircleIcon data-icon="inline-start" aria-hidden="true" />
              Ask coach
            </Link>
          </Button>
        </div>
      </section>

      {/* Floating "Ask coach" shortcut (PRD 5.8) — sits above the mobile tab bar */}
      <Link
        href="/coach"
        aria-label="Ask the coach"
        className="fixed right-4 bottom-24 z-40 flex size-12 items-center justify-center rounded-full border-2 border-foreground bg-primary text-primary-foreground shadow-[3px_3px_0_0_var(--foreground)] transition-transform active:translate-x-0.5 active:translate-y-0.5 active:shadow-none md:right-6 md:bottom-6"
      >
        <MessageCircleIcon className="size-5" aria-hidden="true" />
      </Link>
    </div>
  );
}
