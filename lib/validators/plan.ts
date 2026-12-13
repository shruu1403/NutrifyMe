import { z } from "zod";
import { ISO_DATE_PATTERN } from "@/lib/dates";
import { MEAL_SLOTS } from "@/lib/ai/schemas";

/**
 * Zod shapes for manual plan editing (PRD 5.5 / 8, Day 4). The client sends
 * food ids and quantities only — nutrients are recomputed server-side from the
 * foods table, never trusted from the client.
 */

export const mealTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM (24-hour).");

/** One item as the client sends it: id + quantity, nothing else. */
export const planEditItemSchema = z.object({
  food_id: z.string().uuid("Please pick a food for every item."),
  quantity: z
    .number()
    .positive("Quantity must be more than 0.")
    .max(20, "That's a lot of one item — please check the quantity."),
});

export type PlanEditItem = z.output<typeof planEditItemSchema>;

/**
 * PATCH /api/plan/meal/:id — any subset of editable fields; at least one.
 * `items` replaces the whole item list (recomputed server-side).
 */
export const planMealPatchSchema = z
  .object({
    status: z.enum(["planned", "eaten", "skipped"]).optional(),
    meal_time: mealTimeSchema.nullable().optional(),
    slot: z.enum(MEAL_SLOTS).optional(),
    plan_date: z.string().regex(ISO_DATE_PATTERN, "Date must be YYYY-MM-DD.").optional(),
    position: z.number().int().min(0).max(999).optional(),
    note: z.string().trim().max(300).nullable().optional(),
    items: z.array(planEditItemSchema).min(1, "A meal needs at least one item.").max(10).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Nothing to update.",
  });

export type PlanMealPatch = z.output<typeof planMealPatchSchema>;

/** POST /api/plan/meal — add a custom meal to a day. */
export const planMealAddSchema = z.object({
  plan_date: z.string().regex(ISO_DATE_PATTERN, "Date must be YYYY-MM-DD."),
  slot: z.enum(MEAL_SLOTS),
  meal_time: mealTimeSchema.optional(),
  note: z.string().trim().max(300).optional(),
  items: z.array(planEditItemSchema).min(1, "Add at least one food.").max(10),
});

export type PlanMealAdd = z.output<typeof planMealAddSchema>;
