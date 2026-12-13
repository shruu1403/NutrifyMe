import { SLOT_LABELS, type MealSlot } from "@/lib/ai/schemas";
import type { NutrientTotals } from "@/lib/nutrition/totals";

/**
 * Coach chat-logging helpers (PRD 5.8): pure pieces the chat route uses to
 * decide when the log flow may run and what to confirm with. The heavy work
 * (parse, match, nutrient computation) lives in the existing text-parse
 * pipeline; these helpers stay testable and free of AI.
 */

/**
 * Cheap trigger so only clearly log-flavoured messages spend an AI call on
 * intent detection ("log", "diary", "track", "record", "ate/had ... today").
 * Word-boundary based; "login" or "dialogue" never match.
 */
const LOG_TRIGGER_PATTERN =
  /\b(log|logged|logging|diary|track|tracked|tracking|record|recorded|recording|add (this|it|that|them)|ate (this|that|them)|had (this|that|them))\b/i;

export function looksLikeLogRequest(message: string): boolean {
  return LOG_TRIGGER_PATTERN.test(message);
}

/**
 * Slot to use when the message doesn't state one: the slot whose typical
 * window (PRD 5.2 default meal times) the current hour falls into.
 */
export function fallbackSlotByHour(hour: number): MealSlot {
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 13) return "snack_am";
  if (hour >= 13 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 20) return "snack_pm";
  return "dinner";
}

export interface LoggedItemSummary {
  name: string;
  quantity: number;
  unit: string;
}

export interface ConfirmationInput {
  slot: MealSlot;
  items: LoggedItemSummary[];
  totals: NutrientTotals;
  /** Dishes the matcher couldn't resolve — never guessed numbers for these. */
  unmatched: string[];
  /** Today's running totals AFTER this log was added. */
  todayTotals: NutrientTotals;
  targets: NutrientTotals;
}

/** Whole kcal, one-decimal grams, and a friendly "left for today" line. */
const kcal = (value: number) => Math.round(value).toLocaleString("en-IN");
const grams = (value: number) => Math.round(value * 10) / 10;

export function buildLogConfirmation(input: ConfirmationInput): string {
  const itemList = input.items
    .map((item) => {
      // Quantity 1 reads cleanest as just the food ("Curd", not "1 katori Curd").
      // Names like "Roti (whole wheat, medium)" still count as just "roti".
      const bareName = item.name.replace(/\([^)]*\)/g, "").trim().toLowerCase();
      const label =
        item.quantity === 1
          ? item.name
          : item.unit.trim().toLowerCase() === bareName
            ? `${item.quantity} ${item.name}`
            : `${item.quantity} ${item.unit} ${item.name}`;
      return label.trim();
    })
    .join(", ");
  const lines = [
    `Done! Logged to today's ${SLOT_LABELS[input.slot]}: ${itemList}.`,
    `That's ${kcal(input.totals.calories)} kcal, ${grams(input.totals.protein_g)} g protein, ${grams(input.totals.carbs_g)} g carbs, ${grams(input.totals.fat_g)} g fat, ${grams(input.totals.fibre_g)} g fibre.`,
    `You're at ${kcal(input.todayTotals.calories)} of your ${kcal(input.targets.calories)} kcal today, leaving about ${kcal(Math.max(0, input.targets.calories - input.todayTotals.calories))} kcal.`,
  ];
  if (input.unmatched.length > 0) {
    lines.push(
      `I couldn't match ${input.unmatched.join(", ")} to the food list, so I didn't guess its numbers — add it on the Home page instead.`
    );
  }
  lines.push("You can edit or remove this log on the Home page anytime.");
  return lines.join("\n");
}
