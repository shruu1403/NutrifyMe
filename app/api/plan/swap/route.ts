import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AiError, generateJSON } from "@/lib/ai/provider";
import { conditionHintsLine } from "@/lib/ai/prompts";
import { swapResponseSchema, SLOT_LABELS, type PlanItemResponse } from "@/lib/ai/schemas";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { FOODS_SELECT, loadFoodsForDiet } from "@/lib/foods";
import { computePlanItems } from "@/lib/nutrition/plan-items";
import { sumNutrients, type FoodNutrients, type PlanItemNutrients } from "@/lib/nutrition/totals";

/**
 * POST /api/plan/swap — 3 AI alternative meals for a slot (PRD 5.5 / 8).
 * The model returns food ids + quantities ONLY; nutrients are computed in
 * code from the foods table. Respects diet type, allergies, dislikes, region
 * and confirmed conditions; alternatives differ from the current meal and the
 * other meals that day. Shares the 20/hour AI rate limiter; 503 with a
 * friendly message when the provider is exhausted. Never sends the user's
 * name or email.
 */

const BUSY_MESSAGE = "The AI is busy, please try again in a moment.";

const swapBodySchema = z.object({
  meal_id: z.string().uuid("Please say which meal to swap."),
});

interface ProfileRow {
  diet_type: string;
  region: string;
  goal: string;
  allergies: string[] | null;
  disliked_foods: string[] | null;
  confirmed_conditions: string[] | null;
}

interface MealRow {
  id: string;
  plan_date: string;
  slot: string;
  items: PlanItemNutrients[];
}

/** Exclude foods whose name mentions an allergy or disliked food. */
function isForbidden(food: { name: string }, terms: string[]): boolean {
  const name = food.name.toLowerCase();
  return terms.some((term) => {
    const t = term.trim().toLowerCase();
    return t.length > 1 && name.includes(t);
  });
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

  const parsed = swapBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "Please say which meal to swap." },
      { status: 400 }
    );
  }

  const { data: meal, error: mealError } = await supabase
    .from("plan_meals")
    .select("id, plan_date, slot, items")
    .eq("id", parsed.data.meal_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (mealError) {
    console.error("Failed to load the meal to swap:", mealError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't find that meal. Please try again." },
      { status: 500 }
    );
  }
  if (!meal) {
    return NextResponse.json({ data: null, error: "That meal doesn't exist." }, { status: 404 });
  }
  const mealRow = meal as unknown as MealRow;
  const currentTotals = sumNutrients(mealRow.items);
  const currentIds = new Set(mealRow.items.map((item) => item.food_id));

  // Rate limit AI calls (PRD 8): 20 per user per hour, checked before work.
  const rateLimit = checkAiRateLimit(user.id);
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return NextResponse.json(
      {
        data: null,
        error: `You've used a lot of AI swaps in the last hour. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      { status: 429 }
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("diet_type, region, goal, allergies, disliked_foods, confirmed_conditions")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile) {
    return NextResponse.json(
      { data: null, error: "Please finish onboarding first." },
      { status: 400 }
    );
  }
  const p = profile as ProfileRow;

  // Foods for the diet type + the user's personal foods; allergy/dislike
  // filtering in code (user_foods carry the owner's id already).
  const [{ data: sharedRows, error: foodsError }, { data: userRows }] = await Promise.all([
    loadFoodsForDiet<FoodNutrients>(supabase, p.diet_type, FOODS_SELECT),
    supabase
      .from("user_foods")
      .select(FOODS_SELECT)
      .eq("user_id", user.id),
  ]);
  if (foodsError) {
    console.error("Failed to load foods for swap:", foodsError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load the food list. Please try again." },
      { status: 500 }
    );
  }
  const forbidden = [...(p.allergies ?? []), ...(p.disliked_foods ?? [])];
  const foods: FoodNutrients[] = [
    ...((sharedRows ?? []) as unknown as FoodNutrients[]),
    ...(((userRows ?? []) as unknown as FoodNutrients[]) ?? []),
  ].filter((food) => !isForbidden(food, forbidden));

  // Other meals that day, so the model avoids duplicating them.
  const { data: otherRows } = await supabase
    .from("plan_meals")
    .select("id, slot, items")
    .eq("user_id", user.id)
    .eq("plan_date", mealRow.plan_date)
    .neq("id", mealRow.id);
  const otherMeals = (otherRows ?? []) as unknown as MealRow[];
  const otherIds = new Set(otherMeals.flatMap((other) => other.items.map((item) => item.food_id)));

  const foodLines = foods
    .map(
      (food) =>
        `- ${food.id} | ${food.name} | 1 ${food.serving_unit} = ${Math.round(food.calories)} kcal, ${food.protein_g} g protein`
    )
    .join("\n");
  const currentItemsText = mealRow.items
    .map((item) => `${item.quantity} ${item.unit} ${item.name}`)
    .join(", ");
  const othersText =
    otherMeals.length > 0
      ? otherMeals
          .map(
            (other) =>
              `${SLOT_LABELS[other.slot as keyof typeof SLOT_LABELS] ?? other.slot}: ${other.items
                .map((item) => item.name)
                .join(", ")}`
          )
          .join("; ")
      : "none";

  const prompt = `You are an Indian clinical-style nutrition planner suggesting meal alternatives (not medical advice).
Replace ONE meal for the user, keeping a similar calorie and protein contribution.
Current meal (${SLOT_LABELS[mealRow.slot as keyof typeof SLOT_LABELS] ?? mealRow.slot} on ${mealRow.plan_date}): ${currentItemsText} = about ${currentTotals.calories} kcal and ${currentTotals.protein_g} g protein.
Other meals already planned that day (do not repeat these dishes): ${othersText}.
User: diet=${p.diet_type}, region=${p.region}, goal=${p.goal}.
Allergies (never include): ${p.allergies?.join(", ") || "none"}. Disliked (avoid): ${p.disliked_foods?.join(", ") || "none"}.
${conditionHintsLine(p.confirmed_conditions ?? [])}
Create exactly 3 alternative meals using ONLY foods from FOOD_LIST (use their exact ids), portions in the food's serving unit (e.g. 2 roti, 1 katori dal).
Each alternative: total calories within 10% of the current meal's ${currentTotals.calories} kcal and protein within about 15%; dishes different from the current meal and from the other meals listed; realistic Indian home cooking matching the user's region.
FOOD_LIST:
${foodLines}
Return ONLY JSON: { "alternatives":[{ "note":"one line on why it fits", "items":[{ "food_id":"uuid from FOOD_LIST", "quantity":number }] }] }`;

  let response;
  try {
    response = await generateJSON(prompt, swapResponseSchema, { temperature: 0.7 });
  } catch (error) {
    if (!(error instanceof AiError)) {
      console.error("Swap generation failed:", error instanceof Error ? error.message : error);
    }
    return NextResponse.json({ data: null, error: BUSY_MESSAGE }, { status: 503 });
  }

  // Validate alternatives in code: known food ids only, not the current meal,
  // not a duplicate of another meal that day, no duplicate alternatives.
  const usedSets: string[] = [[...currentIds].sort().join(",")];
  const otherUnion = [...otherIds].sort();
  if (otherUnion.length > 0) usedSets.push(otherUnion.join(","));
  const alternatives: {
    note: string;
    items: PlanItemNutrients[];
    totals: ReturnType<typeof sumNutrients>;
  }[] = [];
  for (const alternative of response.alternatives) {
    if (alternatives.length >= 3) break;
    const valid = alternative.items.filter(
      (item: PlanItemResponse) => !currentIds.has(item.food_id) && !otherIds.has(item.food_id)
    );
    if (valid.length === 0) continue;
    const idSet = [...new Set(valid.map((item) => item.food_id))].sort().join(",");
    if (usedSets.includes(idSet)) continue;

    let computed;
    try {
      const result = await computePlanItems(supabase, user.id, valid);
      if (result.missingIds.length > 0 || result.items.length === 0) continue;
      computed = result.items;
    } catch (error) {
      console.error("Failed to compute swap items:", error instanceof Error ? error.message : error);
      continue;
    }
    usedSets.push(idSet);
    alternatives.push({
      note: alternative.note?.trim() || "A similar-calorie alternative",
      items: computed,
      totals: sumNutrients(computed),
    });
  }

  if (alternatives.length === 0) {
    return NextResponse.json(
      { data: null, error: "The AI couldn't find good alternatives this time. Please try again." },
      { status: 502 }
    );
  }

  return NextResponse.json({ data: { alternatives }, error: null });
}
