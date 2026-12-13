import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { onboardingSchema } from "@/lib/validators/onboarding";
import {
  calculateBmi,
  calculateTargets,
  getEffectiveGoal,
} from "@/lib/nutrition/targets";

/**
 * POST /api/profile — create/update the profile for the logged-in user (PRD 5.2).
 * Validates with the shared onboarding schema, applies the safety rules,
 * computes targets and stores them, then sets onboarding_done = true.
 */
export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json(
      { data: null, error: "Please log in first." },
      { status: 401 }
    );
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

  const parsed = onboardingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        data: null,
        error: "Please check the highlighted fields.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const v = parsed.data;

  // Safety rules are re-applied on the server — the client cannot be trusted:
  // under 18 or BMI < 18.5 forces the goal to "maintain".
  const bmi = calculateBmi(v.weight_kg, v.height_cm);
  const effective = getEffectiveGoal(v.age, bmi, v.goal);

  const targets = calculateTargets({
    age: v.age,
    gender: v.gender,
    height_cm: v.height_cm,
    weight_kg: v.weight_kg,
    activity_level: v.activity_level,
    goal: effective.goal,
  });

  const { error: dbError } = await supabase
    .from("profiles")
    .update({
      name: v.name,
      age: v.age,
      gender: v.gender,
      height_cm: v.height_cm,
      weight_kg: v.weight_kg,
      goal: effective.goal,
      activity_level: v.activity_level,
      diet_type: v.diet_type,
      region: v.region,
      meals_per_day: v.meals_per_day,
      allergies: v.allergies,
      disliked_foods: v.disliked_foods,
      budget: v.budget,
      target_calories: targets.calories,
      target_protein_g: targets.protein_g,
      target_carbs_g: targets.carbs_g,
      target_fat_g: targets.fat_g,
      target_fibre_g: targets.fibre_g,
      onboarding_done: true,
    })
    .eq("id", user.id);

  if (dbError) {
    return NextResponse.json(
      { data: null, error: "We couldn't save your profile. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: { targets }, error: null });
}

/** PATCH /api/profile — partial updates that don't recalculate targets. */
const conditionsPatchSchema = z.object({
  confirmed_conditions: z
    .array(z.string().trim().min(1, "Entries can't be empty").max(80, "Each entry is too long"))
    .max(12, "Please keep the list to 12 items")
    .default([]),
});

export async function PATCH(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json(
      { data: null, error: "Please log in first." },
      { status: 401 }
    );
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

  const parsed = conditionsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        data: null,
        error: "Please check the confirmed conditions list.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const conditions = [...new Set(parsed.data.confirmed_conditions)];
  const { error: dbError } = await supabase
    .from("profiles")
    .update({ confirmed_conditions: conditions })
    .eq("id", user.id);

  if (dbError) {
    return NextResponse.json(
      { data: null, error: "We couldn't save that. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data: { confirmed_conditions: conditions }, error: null });
}
