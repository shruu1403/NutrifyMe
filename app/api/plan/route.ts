import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  dayTotals,
  sumNutrients,
  type NutrientTotals,
  type PlanItemNutrients,
} from "@/lib/nutrition/totals";
import { ISO_DATE_PATTERN, addDays, toISODate } from "@/lib/dates";

/**
 * GET /api/plan?from=YYYY-MM-DD&to=YYYY-MM-DD — the user's planned meals for a
 * date range (defaults to today + 6 days) with daily totals (PRD 5.4 / 8).
 */

const querySchema = z.object({
  from: z.string().regex(ISO_DATE_PATTERN).optional(),
  to: z.string().regex(ISO_DATE_PATTERN).optional(),
});

interface MealRow {
  id: string;
  plan_date: string;
  slot: string;
  meal_time: string | null;
  position: number | null;
  note: string | null;
  status: string;
  items: PlanItemNutrients[];
}

interface TargetsRow {
  target_calories: number | null;
  target_protein_g: number | null;
  target_carbs_g: number | null;
  target_fat_g: number | null;
  target_fibre_g: number | null;
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  const parsed = querySchema.safeParse({
    from: request.nextUrl.searchParams.get("from") ?? undefined,
    to: request.nextUrl.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: "Dates must be YYYY-MM-DD." },
      { status: 400 }
    );
  }

  const today = toISODate(new Date());
  const from = parsed.data.from ?? today;
  const to = parsed.data.to ?? addDays(from, 6);
  if (from > to) {
    return NextResponse.json(
      { data: null, error: "from must be on or before to." },
      { status: 400 }
    );
  }

  const { data: mealRows, error: mealsError } = await supabase
    .from("plan_meals")
    .select("id, plan_date, slot, meal_time, position, note, status, items")
    .eq("user_id", user.id)
    .gte("plan_date", from)
    .lte("plan_date", to)
    .order("plan_date", { ascending: true })
    .order("meal_time", { ascending: true, nullsFirst: false })
    .order("position", { ascending: true });
  if (mealsError) {
    console.error("Failed to load plan meals:", mealsError);
    return NextResponse.json(
      { data: null, error: "We couldn't load your plan. Please try again." },
      { status: 500 }
    );
  }

  const meals = (mealRows ?? []) as unknown as MealRow[];

  // Group rows into days and compute every total in code from the items.
  const byDate = new Map<string, MealRow[]>();
  for (const meal of meals) {
    const list = byDate.get(meal.plan_date) ?? [];
    list.push(meal);
    byDate.set(meal.plan_date, list);
  }

  const days = [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, dayMeals]) => ({
      date,
      totals: dayTotals(dayMeals),
      meals: dayMeals.map((meal) => ({
        id: meal.id,
        slot: meal.slot,
        meal_time: meal.meal_time,
        note: meal.note,
        status: meal.status,
        items: meal.items,
        totals: sumNutrients(meal.items) as NutrientTotals,
      })),
    }));

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "target_calories, target_protein_g, target_carbs_g, target_fat_g, target_fibre_g"
    )
    .eq("id", user.id)
    .maybeSingle();

  const targets = profile
    ? {
        calories: (profile as TargetsRow).target_calories,
        protein_g: (profile as TargetsRow).target_protein_g,
        carbs_g: (profile as TargetsRow).target_carbs_g,
        fat_g: (profile as TargetsRow).target_fat_g,
        fibre_g: (profile as TargetsRow).target_fibre_g,
      }
    : null;

  return NextResponse.json({ data: { from, to, days, targets }, error: null });
}
