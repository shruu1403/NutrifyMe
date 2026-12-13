import type { SupabaseClient } from "@supabase/supabase-js";
import { itemNutrients, type PlanItemNutrients } from "./totals";

/**
 * Server-side item computation for manual plan editing (PRD 5.5, Day 4):
 * the client sends food ids and quantities only; nutrients are ALWAYS computed
 * here from the foods table (or the user's own user_foods rows). Never trusts
 * client numbers.
 */

export interface PlanItemInput {
  food_id: string;
  quantity: number;
}

export async function computePlanItems(
  supabase: SupabaseClient,
  userId: string,
  items: PlanItemInput[]
): Promise<{ items: PlanItemNutrients[]; missingIds: string[] }> {
  const ids = [...new Set(items.map((item) => item.food_id))];
  const byId = new Map<string, Parameters<typeof itemNutrients>[0]>();

  if (ids.length > 0) {
    const { data: sharedRows, error } = await supabase
      .from("foods")
      .select("id, name, serving_unit, calories, protein_g, carbs_g, fat_g, fibre_g")
      .in("id", ids);
    if (error) throw new Error(`foods lookup failed: ${error.message}`);
    for (const food of (sharedRows ?? []) as unknown as Parameters<typeof itemNutrients>[0][]) {
      byId.set(food.id, food);
    }

    // Anything not in the shared table may be one of the user's personal foods.
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      const { data: userRows, error: userError } = await supabase
        .from("user_foods")
        .select("id, name, serving_unit, calories, protein_g, carbs_g, fat_g, fibre_g")
        .eq("user_id", userId)
        .in("id", missing);
      if (!userError) {
        for (const food of (userRows ?? []) as unknown as Parameters<typeof itemNutrients>[0][]) {
          byId.set(food.id, food);
        }
      }
    }
  }

  const computed: PlanItemNutrients[] = [];
  const missingIds: string[] = [];
  for (const item of items) {
    const food = byId.get(item.food_id);
    if (!food) {
      missingIds.push(item.food_id);
      continue;
    }
    computed.push(itemNutrients(food, item.quantity));
  }
  return { items: computed, missingIds };
}
