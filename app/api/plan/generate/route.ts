import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AiError, generateJSON } from "@/lib/ai/provider";
import {
  DEFAULT_MEAL_TIMES,
  planResponseSchema,
  slotsForMealsPerDay,
  type MealSlot,
  type PlanResponse,
} from "@/lib/ai/schemas";
import { buildPlanPrompt, type PlanPromptInput } from "@/lib/ai/prompts";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { FOODS_SELECT, loadFoodsForDiet } from "@/lib/foods";
import {
  calorieScaleFactor,
  fineTuneQuantities,
  isWithinTolerance,
  itemNutrients,
  scaledQuantity,
  sumNutrients,
  type FoodNutrients,
  type NutrientTotals,
  type PlanItemNutrients,
} from "@/lib/nutrition/totals";
import { ISO_DATE_PATTERN, addDays, toISODate } from "@/lib/dates";

/**
 * POST /api/plan/generate — AI meal plan generation (PRD 5.4 / 10.1).
 * The model picks food ids and quantities only; ALL nutrients are computed in
 * code from the foods table, day totals are checked against the targets, and
 * off days are retried once and then auto-scaled with a warning.
 */

const CALORIE_TOLERANCE = 0.08; // PRD 5.4: calories within 8% of target
const PROTEIN_TOLERANCE = 0.15; // and protein within 15%

const generateBodySchema = z.object({
  scope: z.enum(["week", "day"]),
  date: z.string().regex(ISO_DATE_PATTERN).optional(),
  /** "What to do next" items from the user's report (PRD 5.7), day scope. */
  corrections: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
});

interface ProfileRow {
  diet_type: string;
  region: string;
  goal: string;
  meals_per_day: number;
  budget: string;
  allergies: string[] | null;
  disliked_foods: string[] | null;
  confirmed_conditions: string[] | null;
  meal_times: Record<string, string> | null;
  target_calories: number | null;
  target_protein_g: number | null;
  target_carbs_g: number | null;
  target_fat_g: number | null;
}

/** The foods row as loaded: FoodNutrients plus aliases for allergy matching. */
interface FoodRow extends FoodNutrients {
  aliases: string[] | null;
}

/** Internal day shape while building: items keep the food row for re-scaling. */
interface DraftItem {
  food: FoodNutrients;
  quantity: number;
}
interface DraftMeal {
  slot: MealSlot;
  meal_time: string;
  note: string | null;
  items: DraftItem[];
}
interface DraftDay {
  date: string;
  meals: DraftMeal[];
}

/** Exclude foods whose name or aliases mention an allergy or disliked food. */
function isForbidden(
  food: { name: string; aliases: string[] | null },
  terms: string[]
): boolean {
  const haystack = [food.name.toLowerCase(), ...(food.aliases ?? []).map((a) => a.toLowerCase())];
  return terms.some((term) => {
    const t = term.trim().toLowerCase();
    // Skip 1-char terms — they would exclude almost everything ("a" matches "dal").
    return t.length > 1 && haystack.some((h) => h.includes(t));
  });
}

function mealTimeFor(slot: MealSlot, profileTimes: Record<string, string> | null): string {
  return profileTimes?.[slot] || DEFAULT_MEAL_TIMES[slot];
}

/**
 * Turn the model response into draft days aligned to the requested dates:
 * unknown food ids, unusable meals and slots outside meals_per_day are
 * dropped. Returns human-readable issues for the one retry prompt (PRD 5.4).
 */
function buildDraftDays(
  plan: PlanResponse,
  dates: string[],
  allowedSlots: MealSlot[],
  foodsById: Map<string, FoodNutrients>,
  profileTimes: Record<string, string> | null
): { days: DraftDay[]; issues: string[] } {
  const issues = new Set<string>();
  const days: DraftDay[] = [];
  const slotOrder = new Map(allowedSlots.map((slot, index) => [slot, index]));
  const daysByDate = new Map(plan.days.map((day) => [day.date, day]));

  for (const date of dates) {
    // A single-day response may carry a shifted date; accept it for day scope.
    const modelDay = daysByDate.get(date) ?? (dates.length === 1 ? plan.days[0] : undefined);
    if (!modelDay) {
      issues.add(`No "days" entry was returned for ${date}. Every requested date needs one.`);
      continue;
    }

    const meals: DraftMeal[] = [];
    for (const meal of modelDay.meals) {
      if (!slotOrder.has(meal.slot)) continue; // slot not part of meals_per_day
      const items: DraftItem[] = [];
      for (const item of meal.items) {
        const food = foodsById.get(item.food_id);
        if (!food) {
          issues.add(
            `food_id "${item.food_id}" is not in FOOD_LIST — only use the exact ids given.`
          );
          continue;
        }
        items.push({ food, quantity: item.quantity });
      }
      if (items.length === 0) continue;
      meals.push({
        slot: meal.slot,
        meal_time: mealTimeFor(meal.slot, profileTimes),
        note: meal.note?.trim() || null,
        items,
      });
    }

    if (meals.length === 0) {
      issues.add(`No usable meals on ${date}. Every meal needs at least one valid FOOD_LIST item.`);
      continue;
    }
    meals.sort((a, b) => slotOrder.get(a.slot)! - slotOrder.get(b.slot)!);
    days.push({ date, meals });
  }

  return { days, issues: [...issues] };
}

function draftDayTotals(day: DraftDay): NutrientTotals {
  return sumNutrients(
    day.meals.flatMap((meal) =>
      meal.items.map((item) => itemNutrients(item.food, item.quantity))
    )
  );
}

/** Deviation text for a day that misses the calorie/protein tolerances. */
function deviationIssues(
  date: string,
  totals: NutrientTotals,
  targets: PlanPromptInput["targets"]
): string[] {
  const issues: string[] = [];
  if (!isWithinTolerance(totals.calories, targets.calories, CALORIE_TOLERANCE)) {
    const percent = Math.round(((totals.calories - targets.calories) / targets.calories) * 100);
    issues.push(
      `${date}: calories ${totals.calories} kcal vs target ${targets.calories} kcal (${percent >= 0 ? "+" : ""}${percent}%).`
    );
  }
  if (!isWithinTolerance(totals.protein_g, targets.protein_g, PROTEIN_TOLERANCE)) {
    const percent = Math.round(((totals.protein_g - targets.protein_g) / targets.protein_g) * 100);
    issues.push(
      `${date}: protein ${totals.protein_g} g vs target ${targets.protein_g} g (${percent >= 0 ? "+" : ""}${percent}%).`
    );
  }
  return issues;
}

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
      { data: null, error: 'Scope must be "week" or "day", and date must be YYYY-MM-DD.' },
      { status: 400 }
    );
  }
  const { scope, date, corrections } = parsed.data;

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "diet_type, region, goal, meals_per_day, budget, allergies, disliked_foods, confirmed_conditions, meal_times, target_calories, target_protein_g, target_carbs_g, target_fat_g"
    )
    .eq("id", user.id)
    .maybeSingle();
  const p = profile as ProfileRow | null;

  if (!p || !p.target_calories || !p.target_protein_g || !p.target_carbs_g || !p.target_fat_g) {
    return NextResponse.json(
      { data: null, error: "Please finish onboarding so we have your targets first." },
      { status: 400 }
    );
  }

  const targets = {
    calories: p.target_calories,
    protein_g: p.target_protein_g,
    carbs_g: p.target_carbs_g,
    fat_g: p.target_fat_g,
  };

  // Rate limit AI calls (PRD 8): 20 per user per hour, checked before work.
  const rateLimit = checkAiRateLimit(user.id);
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return NextResponse.json(
      {
        data: null,
        error: `You've generated a lot of plans in the last hour. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      { status: 429 }
    );
  }

  const today = toISODate(new Date());
  const dates =
    scope === "week"
      ? Array.from({ length: 7 }, (_, index) => addDays(today, index))
      : [date ?? today];

  // Foods for the user's diet type (PRD 5.4), then allergy/dislike filtering
  // in code so aliases like "phulka" are also caught.
  const { data: rows, error: foodsError } = await loadFoodsForDiet<FoodRow>(
    supabase,
    p.diet_type,
    FOODS_SELECT
  );
  if (foodsError) {
    return NextResponse.json(
      { data: null, error: "We couldn't load the food list. Please try again." },
      { status: 500 }
    );
  }
  const forbidden = [...(p.allergies ?? []), ...(p.disliked_foods ?? [])];
  const foods: FoodRow[] = rows.filter((food) => !isForbidden(food, forbidden));
  if (foods.length < 15) {
    return NextResponse.json(
      {
        data: null,
        error:
          "There aren't enough foods left for your diet and dislikes. Please check your allergies and dislikes in settings.",
      },
      { status: 400 }
    );
  }
  const foodsById = new Map<string, FoodNutrients>(foods.map((food) => [food.id, food]));

  const slots = slotsForMealsPerDay(p.meals_per_day);
  const mealTimes: Partial<Record<MealSlot, string>> = Object.fromEntries(
    slots.map((slot) => [slot, mealTimeFor(slot, p.meal_times)])
  );
  const promptInput: Omit<PlanPromptInput, "feedback"> = {
    scope,
    dates,
    dietType: p.diet_type,
    region: p.region,
    goal: p.goal,
    mealsPerDay: p.meals_per_day,
    budget: p.budget,
    slots,
    mealTimes,
    targets,
    allergies: p.allergies ?? [],
    dislikedFoods: p.disliked_foods ?? [],
    conditions: p.confirmed_conditions ?? [],
    foods: foods.map((food) => ({
      id: food.id,
      name: food.name,
      serving_unit: food.serving_unit,
      calories: food.calories,
      protein_g: food.protein_g,
    })),
    ...(corrections?.length ? { corrections } : {}),
  };

  // First attempt, then exactly one retry with specific deviations as feedback.
  let draft: DraftDay[];
  try {
    const first = await generateJSON(buildPlanPrompt(promptInput), planResponseSchema, {
      temperature: 0.6,
    });
    const firstBuilt = buildDraftDays(first, dates, slots, foodsById, p.meal_times);
    const firstDeviations = firstBuilt.days.flatMap((day) =>
      deviationIssues(day.date, draftDayTotals(day), targets)
    );

    if (firstBuilt.issues.length === 0 && firstDeviations.length === 0) {
      draft = firstBuilt.days;
    } else {
      // Dedupe and cap so the feedback prompt stays small.
      const feedback = [...firstBuilt.issues, ...firstDeviations].slice(0, 10).join(" ");
      const second = await generateJSON(
        buildPlanPrompt({ ...promptInput, feedback }),
        planResponseSchema,
        { temperature: 0.4 }
      );
      const secondBuilt = buildDraftDays(second, dates, slots, foodsById, p.meal_times);

      // Prefer the retry unless it lost days the first attempt already had.
      const retryIsWorse =
        secondBuilt.days.length < dates.length && firstBuilt.days.length === dates.length;
      draft = retryIsWorse ? firstBuilt.days : secondBuilt.days;
    }
  } catch (error) {
    if (error instanceof AiError) {
      return NextResponse.json({ data: null, error: error.message }, { status: 502 });
    }
    console.error("Plan generation failed:", error);
    return NextResponse.json(
      { data: null, error: "The AI service didn't respond. Please try again in a moment." },
      { status: 502 }
    );
  }

  if (draft.length < dates.length) {
    return NextResponse.json(
      { data: null, error: "The AI returned an incomplete plan. Please try again." },
      { status: 502 }
    );
  }

  // Deterministic final pass (Day 4 feedback): whatever the model returned,
  // nudge portions in 0.5-serving steps so every day's calories land on the
  // target from the start — never more than ~1% off when half-portions allow.
  for (const day of draft) {
    const dayItems = day.meals.flatMap((meal) => meal.items);
    const tuned = fineTuneQuantities(
      dayItems.map((item) => ({ caloriesPerServing: item.food.calories, quantity: item.quantity })),
      targets.calories
    );
    dayItems.forEach((item, index) => {
      item.quantity = tuned[index];
    });
  }

  // Last resort (PRD 5.4): scale portions in code toward the calorie target
  // (0.5-step portions) and flag the day.
  const adjusted = draft.map((day) => {
    const totals = draftDayTotals(day);
    const caloriesOff = !isWithinTolerance(totals.calories, targets.calories, CALORIE_TOLERANCE);
    const proteinOff = !isWithinTolerance(totals.protein_g, targets.protein_g, PROTEIN_TOLERANCE);
    if (!caloriesOff && !proteinOff) return { day, totals, warning: null as string | null };

    const factor = calorieScaleFactor(totals.calories, targets.calories);
    for (const meal of day.meals) {
      for (const item of meal.items) {
        item.quantity = scaledQuantity(item.quantity, factor);
      }
    }
    const scaledTotals = draftDayTotals(day);

    const notes: string[] = [];
    if (caloriesOff) {
      notes.push(
        `portions were adjusted automatically to get closer to your ${targets.calories} kcal target (this day is now about ${scaledTotals.calories} kcal)`
      );
    }
    if (!isWithinTolerance(scaledTotals.protein_g, targets.protein_g, PROTEIN_TOLERANCE)) {
      notes.push(`protein is about ${scaledTotals.protein_g} g vs your ${targets.protein_g} g target`);
    }
    return { day, totals: scaledTotals, warning: `We made a small fix: ${notes.join("; ")}.` };
  });

  // Render everything once: same computed items go to the DB and the response.
  const renderedDays = adjusted.map(({ day, totals, warning }) => ({
    date: day.date,
    totals,
    warning,
    meals: day.meals.map((meal) => {
      const items: PlanItemNutrients[] = meal.items.map((item) =>
        itemNutrients(item.food, item.quantity)
      );
      return {
        slot: meal.slot,
        meal_time: meal.meal_time,
        note: meal.note,
        items,
        totals: sumNutrients(items),
      };
    }),
  }));

  // ---- Save: week scope replaces the user's plan; day scope replaces one date.
  if (scope === "week") {
    const { error } = await supabase.from("plans").delete().eq("user_id", user.id);
    if (error) {
      console.error("Failed to clear old plans:", error);
      return NextResponse.json(
        { data: null, error: "We couldn't replace your old plan. Please try again." },
        { status: 500 }
      );
    }

    const { data, error: insertError } = await supabase
      .from("plans")
      .insert({ user_id: user.id, week_start: dates[0] })
      .select("id")
      .single();
    if (insertError || !data) {
      console.error("Failed to create plan:", insertError);
      return NextResponse.json(
        { data: null, error: "We couldn't save your plan. Please try again." },
        { status: 500 }
      );
    }
    const saveError = await saveMeals(supabase, user.id, data.id, renderedDays);
    if (saveError) return saveError;
  } else {
    // Replace only that day's meals in the existing plan (PRD 5.5 regenerate day).
    const { data: existing } = await supabase
      .from("plan_meals")
      .select("plan_id")
      .eq("user_id", user.id)
      .eq("plan_date", dates[0])
      .limit(1)
      .maybeSingle();

    if (existing) {
      const { error } = await supabase
        .from("plan_meals")
        .delete()
        .eq("user_id", user.id)
        .eq("plan_date", dates[0]);
      if (error) {
        console.error("Failed to clear the day's meals:", error);
        return NextResponse.json(
          { data: null, error: "We couldn't replace that day. Please try again." },
          { status: 500 }
        );
      }
      const saveError = await saveMeals(supabase, user.id, existing.plan_id, renderedDays);
      if (saveError) return saveError;
    } else {
      const { data, error: insertError } = await supabase
        .from("plans")
        .insert({ user_id: user.id, week_start: dates[0] })
        .select("id")
        .single();
      if (insertError || !data) {
        console.error("Failed to create plan:", insertError);
        return NextResponse.json(
          { data: null, error: "We couldn't save your plan. Please try again." },
          { status: 500 }
        );
      }
      const saveError = await saveMeals(supabase, user.id, data.id, renderedDays);
      if (saveError) return saveError;
    }
  }

  return NextResponse.json({
    data: {
      scope,
      days: renderedDays.map(({ date, totals, warning, meals }) => ({
        date,
        totals,
        ...(warning ? { warning } : {}),
        meals: meals.map(({ slot, meal_time, note, items, totals: mealTotals }) => ({
          slot,
          meal_time,
          note,
          items,
          totals: mealTotals,
        })),
      })),
    },
    error: null,
  });
}

/** Insert one day's rendered meals; a failure here is a 500. */
async function saveMeals(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  planId: string,
  renderedDays: {
    date: string;
    meals: {
      slot: MealSlot;
      meal_time: string;
      note: string | null;
      items: PlanItemNutrients[];
    }[];
  }[]
): Promise<NextResponse | null> {
  const rows = renderedDays.flatMap((day) =>
    day.meals.map((meal, position) => ({
      plan_id: planId,
      user_id: userId,
      plan_date: day.date,
      slot: meal.slot,
      meal_time: meal.meal_time,
      position,
      note: meal.note,
      items: meal.items,
    }))
  );
  const { error } = await supabase.from("plan_meals").insert(rows);
  if (error) {
    console.error("Failed to save plan meals:", error);
    return NextResponse.json(
      { data: null, error: "We couldn't save your plan meals. Please try again." },
      { status: 500 }
    );
  }
  return null;
}
