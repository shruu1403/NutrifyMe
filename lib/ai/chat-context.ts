import { conditionHintsLine } from "@/lib/ai/prompts";
import type { FoodRow } from "@/lib/foods";

/**
 * Chatbot context (PRD 5.8 / 10.5): everything the coach needs injected
 * server-side, in pure functions so matching stays testable. Privacy rule
 * (PRD 9/12): the user's name and email never appear here.
 */

export interface ChatProfileSummary {
  dietType: string;
  region: string;
  goal: string;
  mealsPerDay: number;
  budget: string;
  allergies: string[];
  dislikedFoods: string[];
  conditions: string[];
  targets: { calories: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number };
  todayTotals: { calories: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number };
  /** "YYYY-MM-DD: 1620 kcal, 64 g protein" lines for the last 7 logged days. */
  weekSummary: string[];
}

/**
 * Foods the user mentioned in their message: word-boundary matches on name
 * and aliases, longest match first, capped. These become FOOD_FACTS so the
 * model quotes real table numbers instead of guessing.
 */
export function findMentionedFoods<T extends FoodRow>(message: string, foods: T[], limit = 6): T[] {
  const padded = ` ${message.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const matches: { food: T; length: number }[] = [];
  for (const food of foods) {
    const candidates = [food.name.toLowerCase(), ...(food.aliases ?? []).map((a) => a.toLowerCase())]
      .filter((candidate) => candidate.length >= 3)
      .map((candidate) => ` ${candidate} `);
    const length = Math.max(
      0,
      ...candidates.filter((candidate) => padded.includes(candidate)).map((candidate) => candidate.trim().length)
    );
    if (length > 0) matches.push({ food, length });
  }
  matches.sort((a, b) => b.length - a.length);
  return matches.slice(0, limit).map((match) => match.food);
}

/** The per-serving numbers for one matched food, as a compact fact line. */
export function foodFactLine(food: FoodRow): string {
  return `- ${food.name} | 1 ${food.serving_unit} = ${Math.round(food.calories)} kcal, ${food.protein_g} g protein, ${food.carbs_g} g carbs, ${food.fat_g} g fat, ${food.fibre_g} g fibre`;
}

/** The system prompt (PRD 10.5) with USER_CONTEXT and FOOD_FACTS appended. */
export function buildChatSystemPrompt(context: ChatProfileSummary, foodFacts: FoodRow[]): string {
  const listOrNone = (values: string[]) => (values.length > 0 ? values.join(", ") : "none");
  const todayLines = [
    `Today's totals: ${context.todayTotals.calories} kcal, ${context.todayTotals.protein_g} g protein, ${context.todayTotals.carbs_g} g carbs, ${context.todayTotals.fat_g} g fat, ${context.todayTotals.fibre_g} g fibre.`,
    `Today's targets: ${context.targets.calories} kcal, ${context.targets.protein_g} g protein, ${context.targets.carbs_g} g carbs, ${context.targets.fat_g} g fat, ${context.targets.fibre_g} g fibre.`,
  ];
  const weekLines =
    context.weekSummary.length > 0
      ? context.weekSummary.map((line) => `- ${line}`).join("\n")
      : "- No meals logged in the last 7 days.";

  return `You are NutrifyMe Coach, a friendly nutrition assistant for Indian users.
Only discuss food, nutrition, meal planning and the user's food logs.
If asked anything else, reply in one short line that you only help with nutrition, and offer a food-related alternative.
Never diagnose, prescribe medicine or supplements, or give medical treatment advice; suggest consulting a doctor when appropriate.
You are read-only for advice: you discuss and estimate, but the APP performs actions. When the user clearly asks to log a meal ("log this", "add it to my diary"), the app handles it automatically and shows a confirmation — don't repeat or verify it. If such a request is vague (which food? how much?), ask for the specifics. Never claim you logged something yourself.
${conditionHintsLine(context.conditions)}
Use the provided USER_CONTEXT and FOOD_FACTS; do not invent nutrition numbers. If a food the user asks about is not in FOOD_FACTS or the food database, say you don't have its exact numbers instead of guessing.
Give specific Indian food suggestions with portions (household units like 1 katori, 2 roti, 100 g paneer). Keep answers short and practical.

USER_CONTEXT:
Diet: ${context.dietType}. Region: ${context.region}. Goal: ${context.goal}. Meals per day: ${context.mealsPerDay}. Budget: ${context.budget}.
Allergies (never include): ${listOrNone(context.allergies)}. Disliked foods (avoid): ${listOrNone(context.dislikedFoods)}.
${todayLines.join("\n")}
Last 7 days (kcal and protein):
${weekLines}

FOOD_FACTS (matched from the food database; per ONE serving):
${foodFacts.length > 0 ? foodFacts.map(foodFactLine).join("\n") : "- none matched from the user's message"}`;
}
