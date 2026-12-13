import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { saveLogSchema, logQuerySchema, logItemSchema, type LogItem } from "@/lib/validators/log";
import { LOG_FOODS_SELECT, USER_FOODS_SELECT, loadUserFoods } from "@/lib/foods";
import {
  itemNutrients,
  sumNutrients,
  type FoodNutrients,
  type NutrientTotals,
} from "@/lib/nutrition/totals";

/**
 * POST /api/log — save a confirmed log (PRD 5.6 / 8). The client sends food
 * ids and quantities only; EVERY nutrient and total is recomputed here from
 * the foods table, never trusted from the client. Saving into a slot that has
 * a planned meal marks that meal "eaten" (PRD 5.6 step 9).
 */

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

  const parsed = saveLogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        data: null,
        error:
          parsed.error.issues[0]?.message ??
          "Please check the items and try again.",
      },
      { status: 400 }
    );
  }
  const { date, slot, source, items } = parsed.data;
  const photoPath = parsed.data.photo_path;

  if (photoPath && !photoPath.startsWith(`${user.id}/`)) {
    return NextResponse.json(
      { data: null, error: "That photo couldn't be attached. Please try again." },
      { status: 400 }
    );
  }

  // Recompute everything from the foods table (never trust client numbers).
  const foodIds = [...new Set(items.map((item) => item.food_id))];
  const { data: foodRows, error: foodsError } = await supabase
    .from("foods")
    .select(LOG_FOODS_SELECT)
    .in("id", foodIds);
  if (foodsError) {
    console.error("Failed to load foods for log:", foodsError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't save your log. Please try again." },
      { status: 500 }
    );
  }
  const foodsById = new Map<string, FoodNutrients & { serving_grams: number | null }>(
    ((foodRows ?? []) as unknown as (FoodNutrients & { serving_grams: number | null })[]).map(
      (food) => [food.id, food]
    )
  );
  // A food_id may also point at the user's personal food list (PRD 5.6).
  for (const userFood of await loadUserFoods(
    supabase,
    user.id,
    `${USER_FOODS_SELECT}, aliases`
  )) {
    if (!foodsById.has(userFood.id)) foodsById.set(userFood.id, userFood);
  }

  const computedItems: LogItem[] = [];
  for (const item of items) {
    const food = foodsById.get(item.food_id);
    if (!food) {
      return NextResponse.json(
        { data: null, error: `We couldn't find "${item.food_id}" in the food list. Please pick the food again.` },
        { status: 400 }
      );
    }
    const nutrients = itemNutrients(food, item.quantity);
    computedItems.push(
      logItemSchema.parse({
        food_id: nutrients.food_id,
        name: nutrients.name,
        quantity: nutrients.quantity,
        unit: nutrients.unit,
        calories: nutrients.calories,
        protein_g: nutrients.protein_g,
        carbs_g: nutrients.carbs_g,
        fat_g: nutrients.fat_g,
        fibre_g: nutrients.fibre_g,
        confidence: item.confidence ?? 1,
        matched: true,
      })
    );
  }

  const totals = sumNutrients(computedItems);

  const { data: inserted, error: insertError } = await supabase
    .from("food_logs")
    .insert({
      user_id: user.id,
      log_date: date,
      slot,
      source,
      ...(photoPath ? { photo_path: photoPath } : {}),
      items: computedItems,
      total_calories: totals.calories,
      total_protein_g: totals.protein_g,
      total_carbs_g: totals.carbs_g,
      total_fat_g: totals.fat_g,
      total_fibre_g: totals.fibre_g,
    })
    .select("id")
    .single();
  if (insertError || !inserted) {
    console.error("Failed to save food log:", insertError);
    return NextResponse.json(
      { data: null, error: "We couldn't save your log. Please try again." },
      { status: 500 }
    );
  }

  // A planned meal for this user/date/slot was just eaten (PRD 5.6).
  const { error: planUpdateError } = await supabase
    .from("plan_meals")
    .update({ status: "eaten" })
    .eq("user_id", user.id)
    .eq("plan_date", date)
    .eq("slot", slot)
    .eq("status", "planned");
  if (planUpdateError) {
    // Non-fatal: the log is saved; the plan badge just may lag.
    console.error("Failed to mark planned meal eaten:", planUpdateError.message);
  }

  return NextResponse.json({
    data: { id: inserted.id, totals },
    error: null,
  });
}

interface StoredItem {
  food_id: string;
  name: string;
  quantity: number;
  unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  confidence: number;
  matched: boolean;
}

interface LogRecord {
  id: string;
  logged_at: string;
  log_date: string;
  slot: string;
  source: string;
  photo_path: string | null;
  items: StoredItem[] | null;
  total_calories: number | null;
  total_protein_g: number | null;
  total_carbs_g: number | null;
  total_fat_g: number | null;
}

/**
 * GET /api/log?date=YYYY-MM-DD (or ?from=&to=) — the user's logs with totals
 * (PRD 8). Totals are recomputed in code from the items; the stored total
 * columns are only a fallback.
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  const parsed = logQuerySchema.safeParse({
    date: request.nextUrl.searchParams.get("date") ?? undefined,
    from: request.nextUrl.searchParams.get("from") ?? undefined,
    to: request.nextUrl.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: "Pass ?date=YYYY-MM-DD, or ?from=YYYY-MM-DD&to=YYYY-MM-DD." },
      { status: 400 }
    );
  }

  let from: string;
  let to: string;
  if (parsed.data.date) {
    from = parsed.data.date;
    to = parsed.data.date;
  } else {
    from = parsed.data.from!;
    to = parsed.data.to!;
    if (from > to) {
      return NextResponse.json(
        { data: null, error: "from must be on or before to." },
        { status: 400 }
      );
    }
  }

  const { data: rows, error } = await supabase
    .from("food_logs")
    .select(
      "id, logged_at, log_date, slot, source, photo_path, items, total_calories, total_protein_g, total_carbs_g, total_fat_g"
    )
    .eq("user_id", user.id)
    .gte("log_date", from)
    .lte("log_date", to)
    .order("log_date", { ascending: true })
    .order("logged_at", { ascending: true });
  if (error) {
    console.error("Failed to load food logs:", error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load your logs. Please try again." },
      { status: 500 }
    );
  }

  const logs = ((rows ?? []) as unknown as LogRecord[]).map((log) => {
    const items = log.items ?? [];
    const itemsSum = sumNutrients(items);
    const totals: NutrientTotals = {
      calories: log.total_calories ?? itemsSum.calories,
      protein_g: log.total_protein_g ?? itemsSum.protein_g,
      carbs_g: log.total_carbs_g ?? itemsSum.carbs_g,
      fat_g: log.total_fat_g ?? itemsSum.fat_g,
      fibre_g: itemsSum.fibre_g,
    };
    return {
      id: log.id,
      logged_at: log.logged_at,
      date: log.log_date,
      slot: log.slot,
      source: log.source,
      photo_path: log.photo_path,
      items,
      totals,
    };
  });

  const rangeTotals = sumNutrients(logs.flatMap((log) => log.items));

  return NextResponse.json({ data: { from, to, logs, totals: rangeTotals }, error: null });
}
