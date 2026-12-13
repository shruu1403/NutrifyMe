import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sumNutrients, type PlanItemNutrients } from "@/lib/nutrition/totals";

/**
 * POST /api/plan/meal/:id/eat — "I ate this" (Day 4): mark the planned meal
 * eaten AND write it into food_logs as today's record, so following the plan
 * tracks "what I ate" exactly like snap/type does (nutrients come from the
 * already-authoritative stored items — no AI, no client numbers). Idempotent:
 * calling it on an already-eaten meal changes nothing.
 */

const MEAL_SELECT = "id, plan_date, slot, meal_time, position, note, status, items";

interface MealRow {
  id: string;
  plan_date: string;
  slot: string;
  status: string;
  items: PlanItemNutrients[] | null;
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ data: null, error: "Please say which meal you ate." }, { status: 400 });
  }

  const { data: meal } = await supabase
    .from("plan_meals")
    .select(MEAL_SELECT)
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  const row = meal as unknown as MealRow | null;
  if (!row) {
    return NextResponse.json({ data: null, error: "That meal doesn't exist." }, { status: 404 });
  }
  if (row.status === "eaten") {
    // Already logged — return the row as-is so a double tap can't double-log.
    return NextResponse.json({ data: row, error: null });
  }
  if (!row.items || row.items.length === 0) {
    return NextResponse.json(
      { data: null, error: "That meal has no items to log." },
      { status: 400 }
    );
  }

  // The stored items already carry code-computed nutrients; add the two log-only
  // fields and reuse them verbatim.
  const logItems = row.items.map((item) => ({ ...item, confidence: 1, matched: true }));
  const totals = sumNutrients(logItems);

  const { error: logError } = await supabase.from("food_logs").insert({
    user_id: user.id,
    log_date: row.plan_date,
    slot: row.slot,
    source: "manual",
    items: logItems,
    total_calories: totals.calories,
    total_protein_g: totals.protein_g,
    total_carbs_g: totals.carbs_g,
    total_fat_g: totals.fat_g,
    total_fibre_g: totals.fibre_g,
  });
  if (logError) {
    console.error("Failed to log the eaten plan meal:", logError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't log that meal. Please try again." },
      { status: 500 }
    );
  }

  const { data: updated, error: updateError } = await supabase
    .from("plan_meals")
    .update({ status: "eaten" })
    .eq("id", id)
    .eq("user_id", user.id)
    .select(MEAL_SELECT)
    .single();
  if (updateError || !updated) {
    // The log is saved; only the badge lags. Tell the client to retry quietly.
    console.error("Failed to mark the plan meal eaten:", updateError?.message ?? "no row");
    return NextResponse.json(
      { data: null, error: "We logged the meal but couldn't update the plan. Refresh the page." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: updated, error: null });
}
