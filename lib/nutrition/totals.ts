/**
 * Pure nutrient math (PRD 5.4 / 13). The foods table stores nutrients per ONE
 * serving_unit; these functions multiply by quantity and sum up. No AI
 * anywhere — the plan generator uses these instead of trusting model numbers.
 */

export interface FoodNutrients {
  id: string;
  name: string;
  serving_unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

/** One planned item with nutrients already computed from the foods table. */
export interface PlanItemNutrients {
  food_id: string;
  name: string;
  quantity: number;
  unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface NutrientTotals {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

type NutrientValue = Pick<
  PlanItemNutrients,
  "calories" | "protein_g" | "carbs_g" | "fat_g" | "fibre_g"
>;

/** Round to 1 decimal (grams). */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Round to the nearest 0.5 — "sensible portion" steps like 1.5 roti, 2 katori. */
export function roundToHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

/** Nutrients for `quantity` servings of a food (per-one-serving values × quantity). */
export function itemNutrients(food: FoodNutrients, quantity: number): PlanItemNutrients {
  return {
    food_id: food.id,
    name: food.name,
    quantity,
    unit: food.serving_unit,
    calories: Math.round(food.calories * quantity),
    protein_g: round1(food.protein_g * quantity),
    carbs_g: round1(food.carbs_g * quantity),
    fat_g: round1(food.fat_g * quantity),
    fibre_g: round1(food.fibre_g * quantity),
  };
}

/** Sum item nutrients — a meal's totals. Calories are whole, macros 1 decimal. */
export function sumNutrients(items: NutrientValue[]): NutrientTotals {
  const sum = (key: keyof NutrientValue) =>
    items.reduce((total, item) => total + item[key], 0);
  return {
    calories: Math.round(sum("calories")),
    protein_g: round1(sum("protein_g")),
    carbs_g: round1(sum("carbs_g")),
    fat_g: round1(sum("fat_g")),
    fibre_g: round1(sum("fibre_g")),
  };
}

/** A day's totals from its meals (each meal carries its items). */
export function dayTotals(
  meals: { items: NutrientValue[] }[]
): NutrientTotals {
  return sumNutrients(meals.flatMap((meal) => meal.items));
}

/** Whether `value` is within `tolerance` (fraction, e.g. 0.08) of `target`. */
export function isWithinTolerance(value: number, target: number, tolerance: number): boolean {
  if (target === 0) return value === 0;
  return Math.abs(value - target) / target <= tolerance;
}

/**
 * Factor that scales a day's calories toward the target, clamped so a wildly
 * off day is only corrected part-way (the plan also gets a warning).
 */
export function calorieScaleFactor(
  dayCalories: number,
  targetCalories: number,
  min = 0.5,
  max = 1.5
): number {
  if (dayCalories <= 0) return 1;
  return Math.min(max, Math.max(min, targetCalories / dayCalories));
}

/** Scale a quantity by `factor` into 0.5 steps, never below `min` (default 0.5). */
export function scaledQuantity(quantity: number, factor: number, min = 0.5): number {
  return Math.max(min, roundToHalf(quantity * factor));
}

/**
 * Deterministic calorie fine-tune (Day 4 feedback): starting from the model's
 * portions, nudge quantities in 0.5-serving steps so the day's calories land
 * as close to `targetCalories` as half-portions allow — "neither less nor
 * more". Each step must strictly shrink the gap and stay within the 0.5–20
 * portion bounds, so the loop always ends. Returns the final quantities in
 * the same order as `items`; nothing is mutated.
 */
export function fineTuneQuantities(
  items: readonly { caloriesPerServing: number; quantity: number }[],
  targetCalories: number
): number[] {
  const quantities = items.map((item) => item.quantity);
  const total = () =>
    quantities.reduce(
      (sum, quantity, index) => sum + items[index].caloriesPerServing * quantity,
      0
    );
  // Stop once within ~1% of target (min 10 kcal) — closer is placebo precision.
  const tolerance = Math.max(10, targetCalories * 0.01);

  for (let guard = 0; guard < 60; guard++) {
    const delta = targetCalories - total();
    if (Math.abs(delta) <= tolerance) break;
    const step = delta > 0 ? 0.5 : -0.5;
    let bestIndex = -1;
    let bestGap = Math.abs(delta);
    for (let index = 0; index < items.length; index++) {
      const stepKcal = items[index].caloriesPerServing * 0.5;
      if (stepKcal <= 0) continue;
      const next = quantities[index] + step;
      if (next < 0.5 || next > 20) continue;
      // Prefer the step that shrinks the gap the most: applying `step` changes
      // the day total by `step * stepKcal * 2`, so delta moves by that much
      // (works for both directions — adding under target, trimming over it).
      const nextDelta = delta - step * stepKcal * 2;
      if (Math.abs(nextDelta) < bestGap) {
        bestGap = Math.abs(nextDelta);
        bestIndex = index;
      }
    }
    if (bestIndex < 0) break; // no legal step helps — this is as close as it gets
    quantities[bestIndex] = quantities[bestIndex] + step;
  }
  return quantities;
}
