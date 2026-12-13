import { describe, expect, it } from "vitest";
import {
  applyGoalAdjustment,
  calculateBmi,
  calculateBmr,
  calculateCarbGrams,
  calculateFatGrams,
  calculateFibreGrams,
  calculateProteinGrams,
  calculateTargets,
  calculateTdee,
  getEffectiveGoal,
  roundTo10,
  type ProfileInput,
} from "./targets";

const male: ProfileInput = {
  age: 30,
  gender: "male",
  height_cm: 175,
  weight_kg: 75,
  activity_level: "moderate",
  goal: "maintain",
};

const female: ProfileInput = {
  age: 30,
  gender: "female",
  height_cm: 165,
  weight_kg: 60,
  activity_level: "moderate",
  goal: "maintain",
};

describe("roundTo10", () => {
  it("rounds to the nearest 10", () => {
    expect(roundTo10(123)).toBe(120);
    expect(roundTo10(125)).toBe(130);
    expect(roundTo10(124.9)).toBe(120);
  });
});

describe("calculateBmr (Mifflin-St Jeor)", () => {
  it("male: 10w + 6.25h - 5a + 5", () => {
    // 750 + 1093.75 - 150 + 5 = 1698.75
    expect(calculateBmr(30, "male", 175, 75)).toBeCloseTo(1698.75);
  });

  it("female: 10w + 6.25h - 5a - 161", () => {
    // 600 + 1031.25 - 150 - 161 = 1320.25
    expect(calculateBmr(30, "female", 165, 60)).toBeCloseTo(1320.25);
  });

  it("other: average of the male and female formulas", () => {
    const base = 10 * 68 + 6.25 * 170 - 5 * 30; // 1592.5
    expect(calculateBmr(30, "other", 170, 68)).toBeCloseTo(base + (5 - 161) / 2); // 1514.5
  });
});

describe("calculateTdee (activity factors)", () => {
  const bmr = 1320.25;

  it.each([
    ["sedentary", 1.2],
    ["light", 1.375],
    ["moderate", 1.55],
    ["active", 1.725],
  ] as const)("applies the %s factor", (level, factor) => {
    expect(calculateTdee(bmr, level)).toBeCloseTo(bmr * factor);
  });
});

describe("applyGoalAdjustment", () => {
  it("lose = 85% of TDEE", () => {
    expect(applyGoalAdjustment(2000, "lose_weight")).toBeCloseTo(1700);
  });
  it("gain = 110% of TDEE", () => {
    expect(applyGoalAdjustment(2000, "gain_muscle")).toBeCloseTo(2200);
  });
  it("maintain = TDEE", () => {
    expect(applyGoalAdjustment(2000, "maintain")).toBe(2000);
  });
});

describe("calculateBmi", () => {
  it("kg / m^2", () => {
    expect(calculateBmi(70, 175)).toBeCloseTo(22.857, 2);
    expect(calculateBmi(50, 170)).toBeLessThan(18.5);
  });
});

describe("getEffectiveGoal (safety rules)", () => {
  it("under 18 blocks weight loss", () => {
    expect(getEffectiveGoal(16, 22, "lose_weight")).toEqual({
      goal: "maintain",
      reason: "under_18",
    });
  });

  it("under 18 keeps a non-weight-loss goal", () => {
    expect(getEffectiveGoal(16, 22, "gain_muscle")).toEqual({
      goal: "gain_muscle",
      reason: "none",
    });
  });

  it("BMI under 18.5 blocks weight loss", () => {
    expect(getEffectiveGoal(25, 17.3, "lose_weight")).toEqual({
      goal: "maintain",
      reason: "low_bmi",
    });
  });

  it("BMI under 18.5 does not block gain or maintain", () => {
    expect(getEffectiveGoal(25, 17.3, "gain_muscle")).toEqual({
      goal: "gain_muscle",
      reason: "none",
    });
  });

  it("normal case passes through", () => {
    expect(getEffectiveGoal(25, 22, "lose_weight")).toEqual({
      goal: "lose_weight",
      reason: "none",
    });
  });
});

describe("macro rules", () => {
  it("protein g/kg: lose 1.6, gain 1.8, maintain 1.2, capped at 2.0", () => {
    expect(calculateProteinGrams(75, "lose_weight")).toBeCloseTo(120);
    expect(calculateProteinGrams(75, "gain_muscle")).toBeCloseTo(135);
    expect(calculateProteinGrams(75, "maintain")).toBeCloseTo(90);
    // The cap can never bind (max is 1.8 g/kg), but the min() must stay a no-op.
    expect(calculateProteinGrams(100, "gain_muscle")).toBeLessThanOrEqual(2.0 * 100);
  });

  it("fat = 25% of calories / 9", () => {
    expect(calculateFatGrams(2000)).toBeCloseTo(2000 * 0.25 / 9);
  });

  it("carbs = remaining calories / 4", () => {
    // fat at 25% of 2000 kcal = 500 kcal; remaining = 2000 - 400 - 500 = 1100 -> 275
    expect(calculateCarbGrams(2000, 100, calculateFatGrams(2000))).toBeCloseTo(275);
  });

  it("fibre = 14 g per 1000 kcal", () => {
    expect(calculateFibreGrams(2000)).toBeCloseTo(28);
  });
});

describe("calculateTargets (end to end)", () => {
  it("male, moderate, maintain", () => {
    // BMR 1698.75 -> TDEE 2633.06 -> kcal 2630; P 90, F 70, C (2630-360-630)/4 = 410, fibre 37 -> 40
    expect(calculateTargets(male)).toEqual({
      bmr: 1700,
      tdee: 2630,
      calories: 2630,
      protein_g: 90,
      carbs_g: 410,
      fat_g: 70,
      fibre_g: 40,
    });
  });

  it("female, moderate, maintain", () => {
    // BMR 1320.25 -> TDEE 2046.39 -> kcal 2050; P 70, F (2050*.25/9=56.9)->60, C (2050-280-540)/4=307.5->310, fibre 28.7->30
    expect(calculateTargets(female)).toEqual({
      bmr: 1320,
      tdee: 2050,
      calories: 2050,
      protein_g: 70,
      carbs_g: 310,
      fat_g: 60,
      fibre_g: 30,
    });
  });

  it("other gender uses the averaged BMR", () => {
    const other: ProfileInput = { ...female, gender: "other" };
    // BMR 1481.25 - 78 = 1403.25 -> TDEE 2175.04 -> kcal 2180
    expect(calculateTargets(other).calories).toBe(2180);
  });

  it.each(["lose_weight", "gain_muscle", "maintain"] as const)(
    "male moderate %s adjusts calories correctly",
    (goal) => {
      const t = calculateTargets({ ...male, goal });
      // TDEE 2633.06: lose 2238.1 -> 2240, gain 2896.4 -> 2900, maintain 2633.1 -> 2630
      expect(t.calories).toBe(goal === "lose_weight" ? 2240 : goal === "gain_muscle" ? 2900 : 2630);
      expect(t.protein_g).toBe(goal === "lose_weight" ? 120 : goal === "gain_muscle" ? 140 : 90);
    }
  );

  it("female activity levels scale TDEE", () => {
    expect(calculateTargets({ ...female, activity_level: "sedentary" }).calories).toBe(1580);
    expect(calculateTargets({ ...female, activity_level: "light" }).calories).toBe(1820);
    expect(calculateTargets({ ...female, activity_level: "moderate" }).calories).toBe(2050);
    expect(calculateTargets({ ...female, activity_level: "active" }).calories).toBe(2280);
  });

  it("enforces the 1500 kcal floor for males", () => {
    // BMI 18.88 (so the low-BMI rule does not trigger).
    // BMR 1125, sedentary TDEE 1350, lose 1147.5 -> floored to 1500
    const t = calculateTargets({
      age: 25,
      gender: "male",
      height_cm: 140,
      weight_kg: 37,
      activity_level: "sedentary",
      goal: "lose_weight",
    });
    expect(t.calories).toBe(1500);
  });

  it("enforces the 1200 kcal floor for females", () => {
    // BMI 18.88. BMR 959, sedentary TDEE 1150.8, lose 978.2 -> floored to 1200
    const t = calculateTargets({
      age: 25,
      gender: "female",
      height_cm: 140,
      weight_kg: 37,
      activity_level: "sedentary",
      goal: "lose_weight",
    });
    expect(t.calories).toBe(1200);
  });

  it("enforces the 1200 kcal floor for other gender", () => {
    // BMI 18.88. BMR 1042, sedentary TDEE 1250.4, lose 1062.8 -> floored to 1200
    const t = calculateTargets({
      age: 25,
      gender: "other",
      height_cm: 140,
      weight_kg: 37,
      activity_level: "sedentary",
      goal: "lose_weight",
    });
    expect(t.calories).toBe(1200);
  });

  it("under 18 is forced to maintain (no weight-loss calories)", () => {
    // BMR 1587.5, moderate TDEE 2460.6 -> maintain 2460 (not lose 2090)
    const t = calculateTargets({
      age: 16,
      gender: "male",
      height_cm: 170,
      weight_kg: 60,
      activity_level: "moderate",
      goal: "lose_weight",
    });
    expect(t.calories).toBe(2460);
    expect(t.calories).not.toBe(2090);
  });

  it("BMI under 18.5 with lose_weight is forced to maintain", () => {
    // BMI 17.3; BMR 1276.5, moderate TDEE 1978.6 -> maintain 1980
    const t = calculateTargets({
      age: 25,
      gender: "female",
      height_cm: 170,
      weight_kg: 50,
      activity_level: "moderate",
      goal: "lose_weight",
    });
    expect(t.calories).toBe(1980);
  });

  it("never returns unrounded numbers", () => {
    const t = calculateTargets(male);
    for (const value of Object.values(t)) {
      expect(value % 10).toBe(0);
    }
  });
});
