import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AiError, generateJSON } from "@/lib/ai/provider";
import { buildReportPrompt } from "@/lib/ai/prompts";
import { reportResponseSchema, type ReportResponse } from "@/lib/ai/schemas";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { loadFoodsForDiet, FOODS_SELECT, loadUserFoods, type FoodRow } from "@/lib/foods";
import { addDays, ISO_DATE_PATTERN, toISODate } from "@/lib/dates";
import { filterFixSuggestions, buildDayFacts, buildWeekFacts, type FactDayInput, type FactItem } from "@/lib/report/facts";
import type { MealSlot } from "@/lib/ai/schemas";

/**
 * POST /api/report/generate — daily/weekly mistake & improvement report
 * (PRD 5.7). Facts are computed in code (lib/report/facts), the LLM only
 * writes prose around them, and the result is cached in daily_reports
 * (unique per user, date, scope) and reused unless regenerate=true.
 */

const generateBodySchema = z.object({
  scope: z.enum(["day", "week"]),
  date: z.string().regex(ISO_DATE_PATTERN).optional(),
  regenerate: z.boolean().optional(),
});

interface ProfileRow {
  diet_type: string;
  region: string;
  goal: string;
  meals_per_day: number;
  allergies: string[] | null;
  disliked_foods: string[] | null;
  confirmed_conditions: string[] | null;
  target_calories: number | null;
  target_protein_g: number | null;
  target_carbs_g: number | null;
  target_fat_g: number | null;
  target_fibre_g: number | null;
}

interface PlannedMealRow {
  plan_date: string;
  slot: string;
  status: string;
  items: FactItem[];
}

interface LogRow {
  log_date: string;
  slot: string;
  items: FactItem[] | null;
}

const EMPTY_REPORT_MESSAGE =
  "Log some meals first — your report compares what you actually ate with your targets and plan.";

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { data: null, error: "That request didn't look right. Please try again." },
      { status: 400 }
    );
  }
  const parsed = generateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: 'Scope must be "day" or "week", and date must be YYYY-MM-DD.' },
      { status: 400 }
    );
  }
  const { scope, regenerate } = parsed.data;
  const date = parsed.data.date ?? toISODate(new Date());

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "diet_type, region, goal, meals_per_day, allergies, disliked_foods, confirmed_conditions, target_calories, target_protein_g, target_carbs_g, target_fat_g, target_fibre_g"
    )
    .eq("id", user.id)
    .maybeSingle();
  const p = profile as ProfileRow | null;
  if (!p || !p.target_calories || !p.target_protein_g) {
    return NextResponse.json(
      { data: null, error: "Please finish onboarding so we have your targets first." },
      { status: 400 }
    );
  }
  const conditions = p.confirmed_conditions ?? [];
  const targets = {
    calories: p.target_calories,
    protein_g: p.target_protein_g,
    carbs_g: p.target_carbs_g ?? 0,
    fat_g: p.target_fat_g ?? 0,
    fibre_g: p.target_fibre_g ?? 0,
  };

  // The report covers today (day) or the last 7 days ending today (week).
  const dates =
    scope === "day" ? [date] : Array.from({ length: 7 }, (_, index) => addDays(date, index - 6));
  const from = dates[0];
  const to = dates[dates.length - 1];

  // Cached report first, unless the user explicitly wants a fresh one.
  if (!regenerate) {
    const { data: cached } = await supabase
      .from("daily_reports")
      .select("score, facts, content, report_date, scope")
      .eq("user_id", user.id)
      .eq("report_date", date)
      .eq("scope", scope)
      .maybeSingle();
    if (cached) {
      return NextResponse.json({
        data: { report: cached, cached: true },
        error: null,
      });
    }
  }

  const [{ data: logRows }, { data: mealRows }] = await Promise.all([
    supabase
      .from("food_logs")
      .select("log_date, slot, items")
      .eq("user_id", user.id)
      .gte("log_date", from)
      .lte("log_date", to)
      .order("logged_at", { ascending: true }),
    supabase
      .from("plan_meals")
      .select("plan_date, slot, status, items")
      .eq("user_id", user.id)
      .gte("plan_date", from)
      .lte("plan_date", to),
  ]);

  const logs = (logRows ?? []) as unknown as LogRow[];
  if (logs.length === 0) {
    return NextResponse.json({ data: { empty: true, message: EMPTY_REPORT_MESSAGE }, error: null });
  }

  const plannedMealsByDate = new Map<string, PlannedMealRow[]>();
  for (const meal of (mealRows ?? []) as unknown as PlannedMealRow[]) {
    const list = plannedMealsByDate.get(meal.plan_date) ?? [];
    list.push(meal);
    plannedMealsByDate.set(meal.plan_date, list);
  }
  const logsByDate = new Map<string, LogRow[]>();
  for (const log of logs) {
    const list = logsByDate.get(log.log_date) ?? [];
    list.push(log);
    logsByDate.set(log.log_date, list);
  }

  const dayInputs: FactDayInput[] = dates.map((day) => ({
    date: day,
    targets,
    plannedMeals: (plannedMealsByDate.get(day) ?? []).map((meal) => ({
      slot: meal.slot as MealSlot,
      status: meal.status as "planned" | "eaten" | "skipped",
      items: meal.items ?? [],
    })),
    logs: (logsByDate.get(day) ?? []).map((log) => ({
      slot: log.slot as MealSlot,
      items: log.items ?? [],
    })),
  }));

  const facts =
    scope === "day"
      ? ({ scope: "day" as const, date, conditions, day: buildDayFacts(dayInputs[0]) } as const)
      : buildWeekFacts(dayInputs, conditions);
  const factsScore = facts.scope === "day" ? facts.day.score : facts.score;

  // Rate limit AI calls (PRD 8), checked before doing the expensive work.
  const rateLimit = checkAiRateLimit(user.id);
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return NextResponse.json(
      {
        data: null,
        error: `You've generated a lot of reports in the last hour. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      { status: 429 }
    );
  }

  // Foods the diet allows, so fix suggestions name real foods (PRD 5.7).
  const [{ data: sharedRows, error: foodsError }, userFoods] = await Promise.all([
    loadFoodsForDiet<FoodRow>(supabase, p.diet_type, FOODS_SELECT),
    loadUserFoods<FoodRow>(supabase, user.id, FOODS_SELECT),
  ]);
  if (foodsError) {
    console.error("Failed to load foods for the report:", foodsError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load your food list. Please try again." },
      { status: 500 }
    );
  }
  const foods: FoodRow[] = [
    ...((sharedRows ?? []) as unknown as FoodRow[]),
    ...(userFoods as unknown as FoodRow[]),
  ];
  const foodLines = foods
    .map(
      (food) =>
        `- ${food.name} | ${food.serving_unit} | ${Math.round(food.calories)} | ${food.protein_g}`
    )
    .join("\n");

  let content: ReportResponse;
  try {
    content = await generateJSON(buildReportPrompt(facts, foodLines), reportResponseSchema, {
      temperature: 0.5,
      systemInstruction:
        "You write short nutrition reports for Indian users. Use only the numbers provided. Never diagnose, never mention supplements or doses.",
    });
  } catch (error) {
    if (error instanceof AiError) {
      return NextResponse.json({ data: null, error: error.message }, { status: 502 });
    }
    console.error("Report generation failed:", error);
    return NextResponse.json(
      { data: null, error: "The AI service didn't respond. Please try again in a moment." },
      { status: 502 }
    );
  }

  // Fix suggestions must name real foods the diet allows — drop the rest.
  content.fixes = filterFixSuggestions(content.fixes, foods);

  const saved = {
    user_id: user.id,
    report_date: date,
    scope,
    score: factsScore,
    facts,
    content,
  };
  const { error: deleteError } = await supabase
    .from("daily_reports")
    .delete()
    .eq("user_id", user.id)
    .eq("report_date", date)
    .eq("scope", scope);
  if (deleteError) {
    console.error("Failed to clear the old report:", deleteError.message);
  }
  const { error: insertError } = await supabase.from("daily_reports").insert(saved);
  if (insertError) {
    console.error("Failed to save the report:", insertError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't save your report. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: { report: saved, cached: false }, error: null });
}
