import { z } from "zod";
import { ISO_DATE_PATTERN } from "@/lib/dates";
import { MEAL_SLOTS } from "@/lib/ai/schemas";

/**
 * Zod shapes for saving and reading food logs (PRD 5.6 / 8). The client sends
 * food ids and quantities only — every nutrient and total is recomputed
 * server-side from the foods table, never trusted from the client.
 */

export const logSlotSchema = z.enum(MEAL_SLOTS);
export type LogSlot = z.output<typeof logSlotSchema>;

export const logSourceSchema = z.enum(["photo", "text", "manual"]);

/** One confirmed item as the client sends it (no nutrients — server computes). */
export const saveLogItemSchema = z.object({
  food_id: z.string().uuid("Please pick a food for every item."),
  quantity: z
    .number()
    .positive("Quantity must be more than 0.")
    .max(20, "That's a lot of one item — please check the quantity."),
  /** Detection confidence carried through from the AI step; 1 when hand-picked. */
  confidence: z.number().min(0).max(1).optional(),
});

export const saveLogSchema = z.object({
  date: z.string().regex(ISO_DATE_PATTERN, "Date must be YYYY-MM-DD."),
  slot: logSlotSchema,
  source: logSourceSchema,
  /** Storage path in the private meal-photos bucket; must be the caller's own. */
  photo_path: z.string().trim().min(5).max(200).optional(),
  items: z
    .array(saveLogItemSchema)
    .min(1, "Add at least one item before saving.")
    .max(15, "A log can hold at most 15 items."),
});

export type SaveLogInput = z.output<typeof saveLogSchema>;

/** The stored item shape (PRD 7 food_logs.items) — nutrients already computed. */
export const logItemSchema = z.object({
  food_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit: z.string(),
  calories: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
  confidence: z.number(),
  matched: z.boolean(),
});

export type LogItem = z.output<typeof logItemSchema>;

/** GET /api/log query: a single date, or a from/to range. */
export const logQuerySchema = z
  .object({
    date: z.string().regex(ISO_DATE_PATTERN).optional(),
    from: z.string().regex(ISO_DATE_PATTERN).optional(),
    to: z.string().regex(ISO_DATE_PATTERN).optional(),
  })
  .refine((query) => query.date !== undefined || (query.from !== undefined && query.to !== undefined), {
    message: "Pass ?date=YYYY-MM-DD, or ?from=YYYY-MM-DD&to=YYYY-MM-DD.",
  });
