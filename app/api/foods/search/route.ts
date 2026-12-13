import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { FOODS_SELECT, USER_FOODS_SELECT, loadFoodsForDiet, loadUserFoods, searchFoods, type FoodRow } from "@/lib/foods";

/**
 * GET /api/foods/search?q=...&limit=10&all=true (PRD 8). Authenticated.
 * Matches name and aliases case-insensitively, prefix matches first, and by
 * default only returns foods allowed for the user's diet type.
 */

const querySchema = z.object({
  q: z.string().trim().min(1, "Type something to search for").max(60, "Search term is too long"),
  limit: z.coerce.number().int().min(1).max(25).default(10),
  all: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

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
    q: request.nextUrl.searchParams.get("q") ?? undefined,
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
    all: request.nextUrl.searchParams.get("all") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: "Search needs a term (max 60 characters)." },
      { status: 400 }
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("diet_type")
    .eq("id", user.id)
    .maybeSingle();
  const dietType = (profile as { diet_type: string | null } | null)?.diet_type ?? "non_veg";

  // all=true skips the diet filter (e.g. to check what a food contains).
  const select = `${FOODS_SELECT}, serving_grams`;
  // The user's personal foods are always searchable too (they bypass the diet
  // filter — the user chose them), and win over an identical shared-DB row.
  const [foodsResult, userFoodsResult] = await Promise.all([
    parsed.data.all
      ? supabase.from("foods").select(select)
      : loadFoodsForDiet<FoodRow & { serving_grams: number | null }>(
          supabase,
          dietType,
          select
        ),
    parsed.data.all
      ? Promise.resolve([])
      : loadUserFoods<FoodRow & { serving_grams: number | null }>(
          supabase,
          user.id,
          USER_FOODS_SELECT
        ),
  ]);
  const { data: rows, error } = foodsResult;
  if (error) {
    console.error("Food search failed:", error);
    return NextResponse.json(
      { data: null, error: "We couldn't search foods right now. Please try again." },
      { status: 500 }
    );
  }

  const foods = searchFoods(
    [...userFoodsResult, ...((rows ?? []) as unknown as (FoodRow & { serving_grams: number | null })[])],
    parsed.data.q,
    parsed.data.limit
  );

  return NextResponse.json({ data: { foods, diet_type: parsed.data.all ? null : dietType }, error: null });
}
