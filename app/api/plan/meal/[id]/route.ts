import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { planMealPatchSchema } from "@/lib/validators/plan";
import { computePlanItems } from "@/lib/nutrition/plan-items";

/**
 * PATCH /api/plan/meal/:id — manual plan editing (PRD 5.5 / 8, Day 4): edit
 * status, meal_time, slot, plan_date, position, note and items. When items
 * change, every item's nutrients are recomputed server-side from the foods
 * table (or the user's personal foods) — client numbers are never trusted.
 * DELETE removes the meal. Both only ever touch rows owned by the caller.
 */

export async function PATCH(
  request: Request,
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
    return NextResponse.json({ data: null, error: "Please say which meal to update." }, { status: 400 });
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

  const parsed = planMealPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "That edit didn't look right." },
      { status: 400 }
    );
  }

  const { items, ...fields } = parsed.data;
  const update: Record<string, unknown> = { ...fields };

  if (items) {
    try {
      const { items: computed, missingIds } = await computePlanItems(supabase, user.id, items);
      if (missingIds.length > 0 || computed.length === 0) {
        return NextResponse.json(
          { data: null, error: "Some foods in this meal couldn't be found. Please pick them again." },
          { status: 400 }
        );
      }
      update.items = computed;
    } catch (error) {
      console.error("Failed to recompute plan items:", error instanceof Error ? error.message : error);
      return NextResponse.json(
        { data: null, error: "We couldn't update the meal. Please try again." },
        { status: 500 }
      );
    }
  }

  const { data: updated, error } = await supabase
    .from("plan_meals")
    .update(update)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id, plan_date, slot, meal_time, position, note, status, items")
    .maybeSingle();
  if (error) {
    console.error("Failed to update the plan meal:", error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't update that meal. Please try again." },
      { status: 500 }
    );
  }
  if (!updated) {
    return NextResponse.json({ data: null, error: "That meal doesn't exist." }, { status: 404 });
  }

  return NextResponse.json({ data: updated, error: null });
}

export async function DELETE(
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
    return NextResponse.json({ data: null, error: "Please say which meal to remove." }, { status: 400 });
  }

  const { data: removed, error } = await supabase
    .from("plan_meals")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Failed to delete the plan meal:", error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't remove that meal. Please try again." },
      { status: 500 }
    );
  }
  if (!removed) {
    return NextResponse.json({ data: null, error: "That meal doesn't exist." }, { status: 404 });
  }

  return NextResponse.json({ data: { id }, error: null });
}
