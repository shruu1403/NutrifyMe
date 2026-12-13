import { z } from "zod";

/**
 * Zod schemas for AI responses (PRD 10.1) plus the plan slot helpers shared
 * by the prompt builder and the generation route.
 */

export const MEAL_SLOTS = ["breakfast", "snack_am", "lunch", "snack_pm", "dinner"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

/** Default slot times — mirrors the profiles.meal_times jsonb default (PRD 7). */
export const DEFAULT_MEAL_TIMES: Record<MealSlot, string> = {
  breakfast: "08:00",
  snack_am: "11:00",
  lunch: "13:30",
  snack_pm: "17:00",
  dinner: "20:30",
};

/** Display names for meal slots (UI only). */
export const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: "Breakfast",
  snack_am: "Mid-morning snack",
  lunch: "Lunch",
  snack_pm: "Evening snack",
  dinner: "Dinner",
};

/**
 * Which slots a day uses for n meals per day (PRD 5.2): 3 = breakfast, lunch,
 * dinner; 4 keeps the evening snack; 5 uses everything.
 */
export function slotsForMealsPerDay(mealsPerDay: number): MealSlot[] {
  if (mealsPerDay <= 3) return ["breakfast", "lunch", "dinner"];
  if (mealsPerDay === 4) return ["breakfast", "lunch", "snack_pm", "dinner"];
  return [...MEAL_SLOTS];
}

/**
 * The model returns food ids and quantities ONLY (PRD 5.4 / 10.1) — nutrients
 * are always computed in code from the foods table, never trusted from the
 * model. `time` is accepted for schema compatibility with 10.1 but ignored:
 * meal times come from the profile.
 */
export const planItemSchema = z.object({
  food_id: z.string().min(1),
  quantity: z.number().positive().max(20),
});

export const planMealSchema = z.object({
  slot: z.enum(MEAL_SLOTS),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  note: z.string().trim().max(300).optional(),
  items: z.array(planItemSchema).min(1, "Every meal needs at least one item").max(10),
});

export const planDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  meals: z.array(planMealSchema).min(1).max(6),
});

export const planResponseSchema = z.object({
  days: z.array(planDaySchema).min(1, "The plan must include at least one day").max(7),
});

export type PlanItemResponse = z.output<typeof planItemSchema>;
export type PlanMealResponse = z.output<typeof planMealSchema>;
export type PlanDayResponse = z.output<typeof planDaySchema>;
export type PlanResponse = z.output<typeof planResponseSchema>;

/**
 * The AI's rough nutrients per ONE unit of the item's detected `unit`
 * (PRD 5.6 personal-food flow). They are NEVER used to compute a log's
 * nutrients — matched items always use the foods table; estimates only fill
 * a user_foods row when the user explicitly agrees to save the dish.
 * Kept lenient; the resolver clamps the values in code.
 */
export const estimateSchema = z.object({
  calories: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
}).partial({ fibre_g: true });

export type Estimate = z.output<typeof estimateSchema>;

/**
 * One item as detected by the vision model or the text parser (PRD 10.2 /
 * 10.3). The model returns names and household-unit quantities (plus a rough
 * per-unit estimate used only for personal foods) — nutrients for logging are
 * computed in code from the foods table. Kept lenient (numbers not
 * over-constrained) so one odd item doesn't fail the whole reply; the
 * resolver sanitises in code.
 */
export const detectedItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  food_id_candidate: z.union([z.string(), z.null()]).optional(),
  quantity: z.number(),
  unit: z.string().trim().min(1).max(30),
  confidence: z.number(),
  estimate: estimateSchema.optional(),
});

/** The meal slot stated in the text ("evening snack"…), when one is. */
const slotHintSchema = z.enum(MEAL_SLOTS).nullable();

export const detectedItemsSchema = z.object({
  items: z.array(detectedItemSchema).max(15),
  notes: z.string().trim().max(300).optional(),
});

/** Text parsing additionally detects which meal slot the note refers to. */
export const parsedTextSchema = detectedItemsSchema.extend({
  slot: slotHintSchema.optional(),
});

/** AI estimate of a food's nutrients per one serving (user-food creation). */
export const foodEstimateSchema = z.object({
  serving_unit: z.string().trim().min(1).max(30),
  calories: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
});

export type DetectedItem = z.output<typeof detectedItemSchema>;
export type DetectedItemsResponse = z.output<typeof detectedItemsSchema>;
export type ParsedText = z.output<typeof parsedTextSchema>;
export type FoodEstimate = z.output<typeof foodEstimateSchema>;

/**
 * Swap-meal response (PRD 5.5): the model returns up to 3 alternative meals as
 * food ids + quantities ONLY — nutrients are computed in code from the foods
 * table, and unusable alternatives are filtered out afterwards.
 */
export const swapResponseSchema = z.object({
  alternatives: z
    .array(
      z.object({
        note: z.string().trim().max(300).optional(),
        items: z.array(planItemSchema).min(1).max(8),
      })
    )
    .max(3),
});

export type SwapResponse = z.output<typeof swapResponseSchema>;

/**
 * Report writer response (PRD 5.7 / 10.4). The model only writes prose around
 * the facts computed in code; evidence must quote the facts JSON. Kept strict
 * on array lengths so one runaway reply cannot blow up the page.
 */
export const reportResponseSchema = z.object({
  went_well: z.array(z.string().trim().min(1).max(300)).max(4),
  mistakes: z
    .array(
      z.object({
        issue: z.string().trim().min(1).max(300),
        evidence: z.string().trim().min(1).max(300),
      })
    )
    .max(6),
  fixes: z
    .array(
      z.object({
        food_suggestion: z.string().trim().min(1).max(200),
        reason: z.string().trim().min(1).max(300),
      })
    )
    .max(5),
});

export type ReportResponse = z.output<typeof reportResponseSchema>;

/**
 * Coach chat-logging (PRD 5.8): one call decides whether the message asks to
 * LOG a meal and, when it does, parses the meal — the same item shape as text
 * parsing (10.3), so nutrients are still computed in code from the foods
 * table. `wants_log` is false for advice/questions, which stream as chat.
 */
export const coachLogSchema = parsedTextSchema.extend({
  wants_log: z.boolean(),
});

export type CoachLog = z.output<typeof coachLogSchema>;
