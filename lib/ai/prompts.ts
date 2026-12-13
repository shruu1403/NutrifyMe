import type { MealSlot } from "./schemas";

/**
 * Prompts for plan generation (PRD 10.1), plate recognition (10.2) and text
 * parsing (10.3). FOOD_LIST is passed as compact lines (id | name | unit |
 * kcal | protein) so ~150 foods fit the context easily. Privacy rule (PRD 9):
 * nothing here may include the user's name or email — only the meal text the
 * user typed for 10.3.
 */

export interface PromptFood {
  id: string;
  name: string;
  serving_unit: string;
  calories: number;
  protein_g: number;
}

export interface PlanPromptInput {
  scope: "week" | "day";
  /** Exact dates the plan must cover, "YYYY-MM-DD". */
  dates: string[];
  dietType: string;
  region: string;
  goal: string;
  mealsPerDay: number;
  budget: string;
  slots: MealSlot[];
  mealTimes: Partial<Record<MealSlot, string>>;
  targets: { calories: number; protein_g: number; carbs_g: number; fat_g: number };
  allergies: string[];
  dislikedFoods: string[];
  conditions: string[];
  foods: PromptFood[];
  /** Deviations from the previous attempt, appended on the single retry (PRD 5.4). */
  feedback?: string;
  /** "What to do next" items from the user's latest report (PRD 5.7 / 5.8). */
  corrections?: string[];
}

function listOrNone(values: string[]): string {
  return values.length > 0 ? values.join(", ") : "none";
}

function foodListLines(foods: PromptFood[]): string {
  return foods
    .map(
      (food) =>
        `- ${food.id} | ${food.name} | 1 ${food.serving_unit} = ${food.calories} kcal, ${food.protein_g} g protein`
    )
    .join("\n");
}

export function buildPlanPrompt(input: PlanPromptInput): string {
  const scopeText =
    input.scope === "week"
      ? `7-day meal plan covering exactly these dates: ${input.dates.join(", ")}`
      : `1-day meal plan for ${input.dates[0]}`;
  const slotsLine = input.slots.join(" | ");
  const timesLine = input.slots
    .map((slot) => `${slot} at ${input.mealTimes[slot] ?? ""}`.trim())
    .join(", ");

  const prompt = `You are an Indian clinical-style nutrition planner creating food plans (not medical advice).
Create a ${scopeText}, using ONLY foods from the provided FOOD_LIST (use their exact ids).
User: diet=${input.dietType}, region=${input.region}, goal=${input.goal}, meals_per_day=${input.mealsPerDay}, budget=${input.budget}.
Daily targets: ${input.targets.calories} kcal, ${input.targets.protein_g} g protein, ${input.targets.carbs_g} g carbs, ${input.targets.fat_g} g fat.
Allergies (never include): ${listOrNone(input.allergies)}. Disliked (avoid): ${listOrNone(input.dislikedFoods)}.
${conditionHintsLine(input.conditions)}
Each day uses exactly these meal slots, in this order: ${slotsLine}. Default meal times for reference: ${timesLine}.
Rules:
- Real Indian meals a household would cook, matching the user's region and diet type. Portions in the food's serving unit (e.g. 2 roti, 1 katori dal).
- Use ONLY ids from FOOD_LIST. Each day's foods must sum as close to the calorie target as possible — never more than 5% under or over, ideally within 2%. Use half portions (e.g. 1.5 katori, 0.5 roti) to close the gap. Stay within 10% of the protein target.
- Do not repeat a main dish more than twice in the week. Vary breakfasts.
- Include a one-line "note" per meal explaining why it fits.
FOOD_LIST:
${foodListLines(input.foods)}
Return ONLY JSON matching:
{ "days":[{ "date":"YYYY-MM-DD", "meals":[{ "slot":"breakfast|snack_am|lunch|snack_pm|dinner", "time":"HH:MM", "note":"string", "items":[{ "food_id":"uuid from FOOD_LIST", "quantity":number }] }] }] }`;

  const corrections = input.corrections?.length
    ? `\n\nALSO apply these corrections from the user's nutrition report (keep everything else on target):\n- ${input.corrections.join("\n- ")}`
    : "";

  return input.feedback
    ? `${prompt}${corrections}\n\nCORRECTIONS — your previous attempt had these problems, fix all of them: ${input.feedback}`
    : `${prompt}${corrections}`;
}

/**
 * Confirmed-deficiency food priorities (PRD 5.10): example foods per declared
 * condition. The app never detects deficiencies and never suggests
 * supplements or doses — food guidance only, plus the doctor line.
 */
const CONDITION_FOOD_HINTS: { match: RegExp; hint: string }[] = [
  { match: /b12/i, hint: "B12 for vegetarians: curd, paneer, milk, fortified foods" },
  { match: /vitamin d/i, hint: "Vitamin D: eggs, fortified milk, mushrooms" },
  { match: /iron|anaemia|anemia/i, hint: "Iron: ragi, spinach, jaggery — pair with vitamin C foods (lemon, amla, citrus)" },
  { match: /calcium/i, hint: "Calcium: milk, curd, ragi, sesame, leafy greens" },
  { match: /folate/i, hint: "Folate: spinach, lentils, chickpeas, beetroot" },
  { match: /zinc/i, hint: "Zinc: legumes, whole grains, paneer, seeds" },
  { match: /protein/i, hint: "Protein: dal, paneer, curd, eggs, soybean, sprouts" },
];

/** A shared line for every prompt that receives the confirmed conditions. */
export function conditionHintsLine(conditions: string[]): string {
  if (conditions.length === 0) {
    return "Confirmed conditions: none.";
  }
  const hints = CONDITION_FOOD_HINTS.filter((entry) =>
    conditions.some((condition) => entry.match.test(condition))
  )
    .map((entry) => entry.hint)
    .join("; ");
  return [
    `Confirmed conditions declared by the user (user-declared only, never diagnose): ${conditions.join(", ")}.`,
    hints ? `Prioritise these foods where relevant: ${hints}.` : "",
    "Always remind the user to follow their doctor's advice; never suggest supplements, doses or medicines.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Report writer (PRD 5.7 / 10.4): the model receives ONLY the facts JSON
 * computed in code and must quote its numbers. FOOD_LIST gives the names
 * it may suggest so fixes stay inside the user's diet type.
 */
export function buildReportPrompt(facts: unknown, foodLines: string): string {
  return `You are a nutrition report writer for an Indian diet-tracking app (not medical advice).
Below is a JSON blob of FACTS computed from the user's logs and plan, and a FOOD_LIST of real foods their diet allows.
Use ONLY the numbers provided in FACTS — never invent, estimate or round nutrition numbers yourself.
When a fact number appears in your text, quote it exactly.
${conditionHintsLine((facts as { conditions?: string[] }).conditions ?? [])}
Allergies (never include): handled in FACTS. Suggest only foods from FOOD_LIST, with portions in household units (e.g. 1 katori dal, 2 roti, 100 g paneer).
Do not diagnose, do not mention supplements, doses or medicines. If FACTS says a day was not logged, ignore it.
Write for the scope in FACTS:
- went_well: 2-3 short positive points citing real numbers.
- mistakes: 2-4 points; each issue gets an "evidence" string quoting the exact fact numbers (e.g. "Protein 38 g vs 100 g target").
- fixes: 2-4 concrete next steps; food_suggestion = a FOOD_LIST food with portion, reason = why it helps (cite a fact number).
Keep every string short, plain and encouraging. Use Indian English.
FACTS:
${JSON.stringify(facts)}
FOOD_LIST (name | unit | kcal per serving | protein g per serving):
${foodLines}
Return ONLY JSON: { "went_well":[""], "mistakes":[{"issue":"","evidence":""}], "fixes":[{"food_suggestion":"","reason":""}] }`;
}

/** Shared line describing the per-unit estimate every item must carry. */
const ESTIMATE_LINE =
  `For EVERY item also return "estimate": its rough nutrition per ONE unit of "unit" —
{"calories":number, "protein_g":number, "carbs_g":number, "fat_g":number, "fibre_g":number}.
Use typical Indian home-cooking values. This is only a fallback for unknown dishes,
never a substitute for the food database.`;

/** Plate recognition (PRD 10.2) — the photo is attached as an inline image. */
export function buildPlatePrompt(): string {
  return `You are analysing a photo of an Indian meal. Identify every distinct food item visible.
For each item return: name (common Indian name), food_id_candidate (null if unsure),
quantity (number), unit (one of roti, katori, glass, piece, plate, tbsp, cup),
confidence (0 to 1). Estimate portions in household units using plate/bowl size as reference.
${ESTIMATE_LINE}
If the image has no food, return an empty list.
Return ONLY JSON: { "items":[{ "name":"", "food_id_candidate":null, "quantity":0, "unit":"", "confidence":0, "estimate":{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"fibre_g":0} }],
 "notes":"short remark about uncertainty" }`;
}

/** Text parsing (PRD 10.3) — same output schema as 10.2, Hinglish normalised. */
export function buildParseTextPrompt(text: string): string {
  const meal = text.trim().replace(/"/g, "'").slice(0, 500);
  return `You are parsing a short note about an Indian meal.
The user typed: "${meal}"
Identify every distinct food item in it. Normalise Hinglish names and Hindi number words
("do roti" = 2 roti, "ek katori dal" = 1 katori dal, "aadha glass doodh" = 0.5 glass milk).
For each item return: name (common Indian name), food_id_candidate (null if unsure),
quantity (number), unit (one of roti, katori, glass, piece, plate, tbsp, cup),
confidence (0 to 1).
${ESTIMATE_LINE}
Also return "slot": if the note states WHICH meal it is ("for breakfast", "in evening
snack", "after lunch"), use one of breakfast|snack_am|lunch|snack_pm|dinner
("evening snack"/"evening" = snack_pm, "morning snack" = snack_am); otherwise null.
If nothing edible is mentioned, return an empty list.
Return ONLY JSON: { "items":[{ "name":"", "food_id_candidate":null, "quantity":0, "unit":"", "confidence":0, "estimate":{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"fibre_g":0} }],
 "slot":null, "notes":"short remark about uncertainty" }`;
}

/**
 * Coach chat-logging (PRD 5.8): intent + parse in one call. Recent chat is
 * included so "log this" resolves "this" to the meal the coach just
 * suggested; the parse rules match buildParseTextPrompt so resolved items go
 * through the exact same code-side nutrient computation.
 */
export function buildCoachLogPrompt(message: string, recentChat: string): string {
  const text = message.trim().replace(/"/g, "'").slice(0, 500);
  const recent = recentChat.trim().replace(/"/g, "'").slice(-600);
  return `You are deciding whether a chat message asks to LOG a meal into the user's food diary, and if so, parsing that meal.
Recent coach chat (may hold the meal the user means by "it" or "this"):
${recent || "- (no earlier chat)"}
New user message: "${text}"
"wants_log" is true ONLY when the user clearly wants food recorded in their diary NOW
("log this meal", "add 2 rotis to my diary", "I ate dal chawal for lunch, please log it").
Advice questions, praise, or talk ABOUT logging ("should I log my water?", "what is the diary?")
are false.
When wants_log is true, parse the meal (resolve "this"/"it" against the recent chat):
items with name (common Indian name), food_id_candidate (null if unsure), quantity (number),
unit (one of roti, katori, glass, piece, plate, tbsp, cup), confidence (0 to 1), and
"estimate": rough nutrition per ONE unit of "unit" ({"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"fibre_g":0}).
"slot" = which meal this is (breakfast|snack_am|lunch|snack_pm|dinner; "evening snack" = snack_pm),
null when unstated. Normalise Hinglish ("do roti" = 2 roti).
When wants_log is false, return empty items and null slot.
Return ONLY JSON: { "wants_log":false, "items":[], "slot":null, "notes":"" }`;
}

/** Estimate a named food's per-serving nutrients (personal food creation). */export function buildEstimatePrompt(name: string): string {
  const food = name.trim().replace(/"/g, "'").slice(0, 120);
  return `You are estimating nutrition for an Indian food the user ate: "${food}".
Give the nutrients for ONE typical household serving, choosing a sensible serving_unit
(one of katori, glass, piece, plate, cup, tbsp, serving).
Assume typical home-style preparation. Fibre may be 0 if unknown.
Return ONLY JSON: { "serving_unit":"", "calories":0, "protein_g":0, "carbs_g":0, "fat_g":0, "fibre_g":0 }`;
}
