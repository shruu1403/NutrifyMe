import { z } from "zod";
import { calculateBmi } from "@/lib/nutrition/targets";

/**
 * The ONE onboarding schema (PRD 5.2): used by the client wizard for inline
 * errors and by POST /api/profile to validate the request. The fields match
 * the profiles table columns.
 */

/** "" / empty strings become undefined so z.coerce.number reports "required" instead of 0. */
const emptyToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const requiredNumber = (message: string) =>
  z.preprocess(emptyToUndefined, z.coerce.number({ error: message }));

export const GENDERS = ["male", "female", "other"] as const;
export const GOALS = ["lose_weight", "gain_muscle", "maintain"] as const;
export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active"] as const;
export const DIET_TYPES = ["veg", "non_veg", "eggetarian", "vegan", "jain"] as const;
export const REGIONS = [
  "north",
  "south",
  "bengali",
  "gujarati",
  "maharashtrian",
  "punjabi",
  "rajasthani",
  "east_odisha",
  "pan_indian",
] as const;
export const BUDGETS = ["low", "medium", "high"] as const;

export const onboardingSchema = z
  .object({
    // Step 1 — Basics
    name: z
      .string()
      .trim()
      .min(1, "Please tell us your name")
      .max(80, "Name is too long (max 80 characters)"),
    age: requiredNumber("Please enter your age")
      .pipe(
        z
          .number()
          .int("Age must be a whole number")
          .min(14, "You must be at least 14 to use NutrifyMe")
          .max(80, "Age must be 80 or below")
      ),
    gender: z.enum(GENDERS, { error: "Please select a gender" }),
    height_cm: requiredNumber("Please enter your height in cm")
      .pipe(
        z
          .number()
          .min(100, "Height should be at least 100 cm")
          .max(250, "Height should be at most 250 cm")
      ),
    weight_kg: requiredNumber("Please enter your weight in kg")
      .pipe(
        z
          .number()
          .min(25, "Weight should be at least 25 kg")
          .max(300, "Weight should be at most 300 kg")
      ),

    // Step 2 — Goal
    goal: z.enum(GOALS, { error: "Please choose a goal" }),
    target_weight_kg: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number({ error: "Target weight must be a number" })
        .min(25, "Target weight should be at least 25 kg")
        .max(300, "Target weight should be at most 300 kg")
        .optional()
    ),

    // Step 3 — Lifestyle
    activity_level: z.enum(ACTIVITY_LEVELS, {
      error: "Please choose your activity level",
    }),

    // Step 4 — Food habits
    diet_type: z.enum(DIET_TYPES, { error: "Please choose your diet type" }),
    region: z.enum(REGIONS, { error: "Please choose your region" }),
    meals_per_day: requiredNumber("Please choose how many meals you eat a day").pipe(
      z.number().int().min(3, "Choose 3, 4 or 5 meals").max(5, "Choose 3, 4 or 5 meals")
    ),
    allergies: z
      .array(z.string().trim().min(1).max(40, "Each allergy is too long"))
      .max(20, "That's a lot of allergies — please keep it to 20")
      .default([]),
    disliked_foods: z
      .array(z.string().trim().min(1).max(40, "Each item is too long"))
      .max(30, "Please keep disliked foods to 30")
      .default([]),
    budget: z.enum(BUDGETS, { error: "Please choose a budget" }).default("medium"),
  })
  .superRefine((v, ctx) => {
    // Safety rule (PRD 12): BMI under 18.5 must not pursue weight loss.
    if (v.goal === "lose_weight") {
      const bmi = calculateBmi(v.weight_kg, v.height_cm);
      if (bmi < 18.5) {
        ctx.addIssue({
          code: "custom",
          path: ["goal"],
          message:
            "Your BMI is under 18.5, so weight loss isn't safe. Please choose 'Maintain' instead.",
        });
      }
    }
  });

export type OnboardingData = z.output<typeof onboardingSchema>;

/** Field lists per wizard step, for filtering inline errors to the current step. */
export const STEP_FIELDS = [
  ["name", "age", "gender", "height_cm", "weight_kg"],
  ["goal", "target_weight_kg"],
  ["activity_level"],
  ["diet_type", "region", "meals_per_day", "allergies", "disliked_foods", "budget"],
] as const;

/** Friendly labels for enum values shown in the UI. */
export const LABELS = {
  gender: { male: "Male", female: "Female", other: "Other" },
  goal: { lose_weight: "Lose weight", gain_muscle: "Gain muscle", maintain: "Maintain" },
  activity_level: {
    sedentary: "Sedentary (desk job, little movement)",
    light: "Light (some walking, 1-2 workouts/week)",
    moderate: "Moderate (active, 3-5 workouts/week)",
    active: "Active (physical job or daily training)",
  },
  diet_type: {
    veg: "Vegetarian",
    non_veg: "Non-vegetarian",
    eggetarian: "Eggetarian",
    vegan: "Vegan",
    jain: "Jain",
  },
  region: {
    north: "North Indian",
    south: "South Indian",
    bengali: "Bengali",
    gujarati: "Gujarati",
    maharashtrian: "Maharashtrian",
    punjabi: "Punjabi",
    rajasthani: "Rajasthani",
    east_odisha: "East / Odisha",
    pan_indian: "Pan-Indian (a bit of everything)",
  },
  budget: { low: "Low", medium: "Medium", high: "High" },
} as const;

/** Build the JSON payload for POST /api/profile from raw (stringy) form state. */
export function buildProfilePayload(state: Record<string, unknown>) {
  return onboardingSchema.parse(state);
}
