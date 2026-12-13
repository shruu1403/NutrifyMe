import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { planMealAddSchema } from "@/lib/validators/plan";
import { computePlanItems } from "@/lib/nutrition/plan-items";
import { DEFAULT_MEAL_TIMES } from "@/lib/ai/schemas";
import { addDays, fromISODate, toISODate } from "@/lib/dates";

/**
 * POST /api/plan/meal — add a custom meal to a day (PRD 5.5 / 8, Day 4).
 * Nutrients are computed server-side from the foods table (or the user's
 * personal foods). The meal attaches to the user's plan covering that date;
 * if no plan covers it yet, a new plan is created starting that week.
 */

/** Monday of the week containing `iso` (the user's local calendar week). */
function mondayOfWeek(iso: string): string {
  const date = fromISODate(iso);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return toISODate(date);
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

  const parsed = planMealAddSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "That meal didn't look right." },
      { status: 400 }
    );
  }
  const { plan_date, slot, meal_time, note, items } = parsed.data;

  let computed;
  try {
    const result = await computePlanItems(supabase, user.id, items);
    if (result.missingIds.length > 0 || result.items.length === 0) {
      return NextResponse.json(
        { data: null, error: "Some foods couldn't be found. Please pick them again." },
        { status: 400 }
      );
    }
    computed = result.items;
  } catch (error) {
    console.error("Failed to compute plan items:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { data: null, error: "We couldn't add that meal. Please try again." },
      { status: 500 }
    );
  }

  // Attach to the plan covering this date: a meal already planned that date is
  // the quickest signal; otherwise scan the user's plans' week ranges.
  let planId: string | null = null;
  const { data: sameDay } = await supabase
    .from("plan_meals")
    .select("plan_id")
    .eq("user_id", user.id)
    .eq("plan_date", plan_date)
    .limit(1)
    .maybeSingle();
  if (sameDay) {
    planId = (sameDay as unknown as { plan_id: string }).plan_id;
  } else {
    const { data: plans } = await supabase
      .from("plans")
      .select("id, week_start")
      .eq("user_id", user.id)
      .lte("week_start", plan_date);
    for (const plan of (plans ?? []) as unknown as { id: string; week_start: string }[]) {
      if (plan_date <= addDays(plan.week_start, 6)) {
        planId = plan.id;
        break;
      }
    }
    if (!planId) {
      const { data: created, error: createError } = await supabase
        .from("plans")
        .insert({ user_id: user.id, week_start: mondayOfWeek(plan_date) })
        .select("id")
        .single();
      if (createError || !created) {
        console.error("Failed to create a plan:", createError);
        return NextResponse.json(
          { data: null, error: "We couldn't add that meal. Please try again." },
          { status: 500 }
        );
      }
      planId = created.id;
    }
  }

  // Position: after the existing meals in the same day + slot.
  const { data: siblings } = await supabase
    .from("plan_meals")
    .select("position")
    .eq("user_id", user.id)
    .eq("plan_date", plan_date)
    .eq("slot", slot);
  const maxPosition = ((siblings ?? []) as unknown as { position: number | null }[]).reduce(
    (max, row) => Math.max(max, row.position ?? 0),
    -1
  );

  const { data: created, error: insertError } = await supabase
    .from("plan_meals")
    .insert({
      plan_id: planId,
      user_id: user.id,
      plan_date,
      slot,
      meal_time: meal_time ?? DEFAULT_MEAL_TIMES[slot],
      position: maxPosition + 1,
      note: note ?? null,
      status: "planned",
      items: computed,
    })
    .select("id, plan_date, slot, meal_time, position, note, status, items")
    .single();
  if (insertError || !created) {
    console.error("Failed to add the plan meal:", insertError);
    return NextResponse.json(
      { data: null, error: "We couldn't add that meal. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: created, error: null });
}
