import { describe, expect, it } from "vitest";
import {
  calorieScaleFactor,
  dayTotals,
  fineTuneQuantities,
  isWithinTolerance,
  itemNutrients,
  round1,
  roundToHalf,
  scaledQuantity,
  sumNutrients,
  type FoodNutrients,
} from "./totals";

// Values match the seed rows (per ONE serving_unit).
const roti: FoodNutrients = {
  id: "roti-id",
  name: "Roti (whole wheat, medium)",
  serving_unit: "roti",
  calories: 120,
  protein_g: 3.5,
  carbs_g: 22,
  fat_g: 2.0,
  fibre_g: 3.0,
};

const dal: FoodNutrients = {
  id: "dal-id",
  name: "Dal tadka",
  serving_unit: "katori",
  calories: 150,
  protein_g: 7.0,
  carbs_g: 20,
  fat_g: 4.5,
  fibre_g: 4.0,
};

describe("round1", () => {
  it("rounds to 1 decimal", () => {
    expect(round1(7.14)).toBe(7.1);
    expect(round1(7.16)).toBe(7.2);
    expect(round1(10)).toBe(10);
  });
});

describe("roundToHalf", () => {
  it("rounds to the nearest 0.5", () => {
    expect(roundToHalf(1.2)).toBe(1);
    expect(roundToHalf(1.3)).toBe(1.5);
    expect(roundToHalf(2)).toBe(2);
    expect(roundToHalf(2.75)).toBe(3);
  });
});

describe("itemNutrients", () => {
  it("scales per-one-serving values by quantity", () => {
    expect(itemNutrients(roti, 2)).toEqual({
      food_id: "roti-id",
      name: "Roti (whole wheat, medium)",
      quantity: 2,
      unit: "roti",
      calories: 240,
      protein_g: 7,
      carbs_g: 44,
      fat_g: 4,
      fibre_g: 6,
    });
  });

  it("handles fractional quantities with sensible rounding", () => {
    const item = itemNutrients(dal, 1.5);
    expect(item.calories).toBe(225); // 150 * 1.5
    expect(item.protein_g).toBe(10.5);
    expect(item.fat_g).toBeCloseTo(6.8); // 6.75 -> 6.8
  });

  it("keeps the food's serving unit", () => {
    expect(itemNutrients(dal, 3).unit).toBe("katori");
  });
});

describe("sumNutrients (meal totals)", () => {
  it("sums items and rounds sensibly", () => {
    const totals = sumNutrients([itemNutrients(roti, 2), itemNutrients(dal, 1.5)]);
    expect(totals.calories).toBe(465); // 240 + 225
    expect(totals.protein_g).toBe(17.5); // 7 + 10.5
    expect(totals.carbs_g).toBeCloseTo(74); // 44 + 30
    expect(totals.fat_g).toBeCloseTo(10.8); // 4 + 6.75
    expect(totals.fibre_g).toBeCloseTo(12); // 6 + 6
  });

  it("returns zeros for an empty meal", () => {
    expect(sumNutrients([])).toEqual({
      calories: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      fibre_g: 0,
    });
  });
});

describe("dayTotals", () => {
  it("sums every meal's items", () => {
    const totals = dayTotals([
      { items: [itemNutrients(roti, 2)] },
      { items: [itemNutrients(dal, 1), itemNutrients(dal, 1)] },
    ]);
    expect(totals.calories).toBe(540); // 240 + 150 + 150
    expect(totals.protein_g).toBe(21); // 7 + 7 + 7
  });

  it("handles a day with no meals", () => {
    expect(dayTotals([]).calories).toBe(0);
  });
});

describe("isWithinTolerance", () => {
  it("accepts values within the tolerance fraction", () => {
    expect(isWithinTolerance(2000, 2000, 0.08)).toBe(true);
    expect(isWithinTolerance(1900, 2000, 0.08)).toBe(true); // 5% below
    expect(isWithinTolerance(2159, 2000, 0.08)).toBe(true); // 7.95% above
  });

  it("rejects values outside the tolerance", () => {
    expect(isWithinTolerance(1839, 2000, 0.08)).toBe(false); // 8.05% below
    expect(isWithinTolerance(100, 70, 0.15)).toBe(false);
  });

  it("a zero target only matches a zero value", () => {
    expect(isWithinTolerance(0, 0, 0.08)).toBe(true);
    expect(isWithinTolerance(1, 0, 0.08)).toBe(false);
  });
});

describe("calorieScaleFactor", () => {
  it("computes target / actual", () => {
    expect(calorieScaleFactor(2000, 1000)).toBeCloseTo(0.5);
    expect(calorieScaleFactor(1800, 2000)).toBeCloseTo(2000 / 1800);
  });

  it("clamps to [0.5, 1.5]", () => {
    expect(calorieScaleFactor(4000, 2000)).toBe(0.5);
    expect(calorieScaleFactor(1000, 2000)).toBe(1.5);
  });

  it("never divides by zero", () => {
    expect(calorieScaleFactor(0, 2000)).toBe(1);
  });
});

describe("scaledQuantity", () => {
  it("scales into 0.5 steps", () => {
    expect(scaledQuantity(2, 1.2)).toBe(2.5); // 2.4 -> 2.5
    expect(scaledQuantity(3, 0.8)).toBe(2.5); // 2.4 -> 2.5
  });

  it("never goes below half a serving", () => {
    expect(scaledQuantity(1, 0.5)).toBe(0.5);
    expect(scaledQuantity(0.5, 0.5)).toBe(0.5);
  });
});

describe("fineTuneQuantities", () => {
  it("lands the day on the target when half-portions allow", () => {
    // 400 kcal/serving x 2 = 800; 200 x 3 = 600; 100 x 1 = 100 → 1500 total.
    const items = [
      { caloriesPerServing: 400, quantity: 2 },
      { caloriesPerServing: 200, quantity: 3 },
      { caloriesPerServing: 100, quantity: 1 },
    ];
    const tuned = fineTuneQuantities(items, 1510);
    const total = tuned.reduce((sum, q, i) => sum + q * items[i].caloriesPerServing, 0);
    expect(Math.abs(total - 1510)).toBeLessThanOrEqual(Math.max(10, 1510 * 0.01));
    // Quantities stay in 0.5 steps and never shrink below half a serving.
    for (const q of tuned) {
      expect(q).toBeGreaterThanOrEqual(0.5);
      expect(q * 2).toBe(Math.round(q * 2));
    }
  });

  it("already-balanced days come back unchanged", () => {
    const items = [{ caloriesPerServing: 250, quantity: 6 }];
    expect(fineTuneQuantities(items, 1500)).toEqual([6]);
  });

  it("never mutates the input", () => {
    const items = [{ caloriesPerServing: 300, quantity: 2 }];
    fineTuneQuantities(items, 1000);
    expect(items[0].quantity).toBe(2);
  });

  it("stops at the bounds when the target is unreachable", () => {
    // 100 kcal x 0.5 min = 50 total; target 2000 can't be reached with cap 20.
    const items = [{ caloriesPerServing: 100, quantity: 1 }];
    const tuned = fineTuneQuantities(items, 2000);
    expect(tuned[0]).toBe(20); // capped, no infinite loop
  });
});
