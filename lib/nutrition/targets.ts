/**
 * Deterministic daily target calculation (PRD Section 5.3). No AI involved.
 * All functions are pure so they can be unit-tested and reused on the server.
 */

export type Gender = "male" | "female" | "other";
export type ActivityLevel = "sedentary" | "light" | "moderate" | "active";
export type Goal = "lose_weight" | "gain_muscle" | "maintain";

export interface ProfileInput {
  age: number;
  gender: Gender;
  height_cm: number;
  weight_kg: number;
  activity_level: ActivityLevel;
  goal: Goal;
}

export interface Targets {
  bmr: number;
  tdee: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
};

/** Safety floors (PRD 5.3 / 12): never below these calories. */
export const CALORIE_FLOORS: Record<Gender, number> = {
  female: 1200,
  other: 1200,
  male: 1500,
};

/** Round to the nearest 10. */
export function roundTo10(n: number): number {
  return Math.round(n / 10) * 10;
}

/** Mifflin-St Jeor BMR. "other" is the average of the male and female formulas. */
export function calculateBmr(age: number, gender: Gender, heightCm: number, weightKg: number): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  if (gender === "male") return base + 5;
  if (gender === "female") return base - 161;
  return base + (5 + -161) / 2;
}

/** TDEE = BMR x activity factor. */
export function calculateTdee(bmr: number, activityLevel: ActivityLevel): number {
  return bmr * ACTIVITY_FACTORS[activityLevel];
}

/** Goal adjustment: lose 85% of TDEE, gain 110%, maintain 100%. */
export function applyGoalAdjustment(tdee: number, goal: Goal): number {
  if (goal === "lose_weight") return tdee * 0.85;
  if (goal === "gain_muscle") return tdee * 1.1;
  return tdee;
}

/** BMI = kg / m^2. */
export function calculateBmi(weightKg: number, heightCm: number): number {
  const heightM = heightCm / 100;
  return weightKg / (heightM * heightM);
}

/**
 * Effective goal after the safety rules (PRD 5.2 / 12):
 * - under 18: weight loss is never allowed, goal becomes "maintain".
 * - BMI under 18.5 with a weight-loss goal: blocked, suggest "maintain".
 */
export function getEffectiveGoal(
  age: number,
  bmi: number,
  goal: Goal
): { goal: Goal; reason: "none" | "under_18" | "low_bmi" } {
  if (age < 18) {
    return goal === "lose_weight"
      ? { goal: "maintain", reason: "under_18" }
      : { goal, reason: "none" };
  }
  if (bmi < 18.5 && goal === "lose_weight") {
    return { goal: "maintain", reason: "low_bmi" };
  }
  return { goal, reason: "none" };
}

/**
 * Protein g/kg by goal (PRD 5.3): lose 1.6, gain 1.8, maintain 1.2, cap 2.0.
 */
export function calculateProteinGrams(weightKg: number, goal: Goal): number {
  const perKg = goal === "lose_weight" ? 1.6 : goal === "gain_muscle" ? 1.8 : 1.2;
  return Math.min(perKg, 2.0) * weightKg;
}

/** Fat: 25% of calories / 9. */
export function calculateFatGrams(calories: number): number {
  return (calories * 0.25) / 9;
}

/** Carbs: remaining calories / 4. */
export function calculateCarbGrams(calories: number, proteinG: number, fatG: number): number {
  const remaining = calories - proteinG * 4 - fatG * 9;
  return remaining / 4;
}

/** Fibre: 14 g per 1000 kcal. */
export function calculateFibreGrams(calories: number): number {
  return (calories / 1000) * 14;
}

/** Full calculation: BMR -> TDEE -> goal adjustment -> floor -> macros -> rounding. */
export function calculateTargets(input: ProfileInput): Targets {
  const bmi = calculateBmi(input.weight_kg, input.height_cm);
  const { goal } = getEffectiveGoal(input.age, bmi, input.goal);

  const bmr = calculateBmr(input.age, input.gender, input.height_cm, input.weight_kg);
  const tdee = calculateTdee(bmr, input.activity_level);
  const adjusted = applyGoalAdjustment(tdee, goal);

  const floor = CALORIE_FLOORS[input.gender];
  const calories = roundTo10(Math.max(adjusted, floor));

  const protein_g = roundTo10(calculateProteinGrams(input.weight_kg, goal));
  const fat_g = roundTo10(calculateFatGrams(calories));
  const carbs_g = roundTo10(calculateCarbGrams(calories, protein_g, fat_g));
  const fibre_g = roundTo10(calculateFibreGrams(calories));

  return { bmr: roundTo10(bmr), tdee: roundTo10(tdee), calories, protein_g, carbs_g, fat_g, fibre_g };
}
