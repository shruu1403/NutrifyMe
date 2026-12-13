import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

/**
 * Food-table helpers shared by plan generation and food search: one place
 * that knows how diet_type maps to diet_tags, and how matching works.
 */

/** The columns both the plan generator and the search endpoint need. */
export const FOODS_SELECT =
  "id, name, aliases, serving_unit, calories, protein_g, carbs_g, fat_g, fibre_g";

/** Log matching also converts units, which needs serving_grams (PRD 5.6). */
export const LOG_FOODS_SELECT = `${FOODS_SELECT}, serving_grams`;

/** The columns the matcher, log recomputation and confirm screen need. */
export const USER_FOODS_SELECT =
  "id, name, serving_unit, serving_grams, calories, protein_g, carbs_g, fat_g, fibre_g";

/**
 * The user's personal foods (PRD 5.6 personal list): dishes they saved because
 * the shared foods table didn't know them. Returned in MatchFood-compatible
 * shape so the matcher treats them like any other row. If the user_foods
 * table doesn't exist yet (feature not migrated), the list is simply empty —
 * the app degrades to the pre-personal-foods behaviour instead of failing.
 */
export async function loadUserFoods<T = FoodRow & { serving_grams: number | null }>(
  supabase: SupabaseClient,
  userId: string,
  select: string
): Promise<(T & { personal: boolean })[]> {
  const { data, error } = await supabase
    .from("user_foods")
    .select(select)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    // PGRST205 / "Could not find the table" = the migration hasn't been run.
    if (error.code === "PGRST205" || /could not find the table/i.test(error.message)) {
      return [];
    }
    console.error("Failed to load user foods:", error.message);
    return [];
  }
  return (data ?? []).map((row) => ({ personal: true, ...(row as T) })) as unknown as (T & {
    personal: boolean;
  })[];
}

export interface FoodRow {
  id: string;
  name: string;
  aliases: string[] | null;
  serving_unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

/**
 * Restrict the foods query to the user's diet type via diet_tags (PRD 5.4).
 * non_veg gets everything; eggetarian gets veg foods plus the egg dishes
 * (tagged eggetarian, some also non_veg).
 */
export async function loadFoodsForDiet<T = FoodRow>(
  supabase: SupabaseClient,
  dietType: string,
  select: string
): Promise<{ data: T[]; error: PostgrestError | null }> {
  let query = supabase.from("foods").select(select);
  switch (dietType) {
    case "veg":
      query = query.contains("diet_tags", ["veg"]);
      break;
    case "vegan":
      query = query.contains("diet_tags", ["vegan"]);
      break;
    case "jain":
      query = query.contains("diet_tags", ["jain"]);
      break;
    case "eggetarian":
      query = query.or("diet_tags.cs.{veg},diet_tags.cs.{eggetarian}");
      break;
    default:
      break; // non_veg: everything is allowed
  }
  const { data, error } = await query;
  return { data: (data ?? []) as unknown as T[], error };
}

/**
 * Case-insensitive match on name and aliases, prefix matches ranked first
 * (PRD 8: GET /api/foods/search). Pure so it stays testable.
 */
export function searchFoods<T extends FoodRow>(foods: T[], term: string, limit: number): T[] {
  const q = term.trim().toLowerCase();
  if (!q) return [];

  const scored: { food: T; rank: number }[] = [];
  for (const food of foods) {
    const name = food.name.toLowerCase();
    const aliases = (food.aliases ?? []).map((alias) => alias.toLowerCase());
    let rank: number;
    if (name.startsWith(q)) rank = 0;
    else if (aliases.some((alias) => alias.startsWith(q))) rank = 1;
    else if (name.includes(q)) rank = 2;
    else if (aliases.some((alias) => alias.includes(q))) rank = 3;
    else continue;
    scored.push({ food, rank });
  }

  scored.sort((a, b) => a.rank - b.rank || a.food.name.localeCompare(b.food.name));
  return scored.slice(0, limit).map((entry) => entry.food);
}
