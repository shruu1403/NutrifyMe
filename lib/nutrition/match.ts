import { itemNutrients, round1, roundToHalf, type FoodNutrients, type PlanItemNutrients } from "./totals";

/**
 * Food matching for logging (PRD 5.6): map an AI-detected item name to a row
 * in the foods table — exact name, then alias (case-insensitive), then fuzzy
 * on name/aliases with normalised spelling and Hinglish handling. Nutrients
 * are ALWAYS computed in code from the matched row; unmatched items come back
 * with matched: false so the user can pick a food. Pure — no I/O, fully tested.
 */

/** The foods-row shape matching needs (LOG_FOODS_SELECT). */
export interface MatchFood extends FoodNutrients {
  aliases: string[] | null;
  serving_grams: number | null;
  /** True for the user's own saved dishes (PRD 5.6 personal foods), which
   * match eagerly: they use their own wording, and the AI renames dishes
   * ("fruit" -> "Mixed Fruits"), so partial (0.50) matches are accepted. */
  personal?: boolean;
}

export interface DetectedItemInput {
  name: string;
  food_id_candidate?: string | null;
  quantity: number;
  unit: string;
  confidence: number;
  /** AI's rough nutrients per ONE unit of `unit` (only used for personal foods). */
  estimate?: {
    calories?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
    fibre_g?: number;
  } | null;
}

export interface FoodMatch {
  food: MatchFood;
  /** 0..1 — how confident the match is (1 = exact id/name). */
  score: number;
  /** Quantity from a leading Hinglish number word ("do roti" -> 2). */
  quantityHint: number | null;
}

export interface ResolvedItem {
  detected_name: string;
  confidence: number;
  matched: boolean;
  match_score: number | null;
  food: MatchFood | null;
  /** Quantity in the food's serving_unit after unit conversion. */
  quantity: number;
  unit: string;
  unit_converted: boolean;
  /** Shown to the user when the detected unit couldn't be converted. */
  unit_warning: string | null;
  nutrients: PlanItemNutrients | null;
  /** The AI's per-unit estimate, kept only when the item is unmatched so the
   * user can confirm "save to my foods" (matched items never use it). */
  estimate: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fibre_g: number;
  } | null;
}

export const MATCH_THRESHOLD = 0.55;
/** Shared-DB rows need ≥0.55; the user's OWN dishes are trusted more loosely. */
export const PERSONAL_MATCH_THRESHOLD = 0.5;

/** Filler words that carry no food meaning ("roti with plain dal" -> "roti dal"). */
const FILLER_WORDS = new Set([
  "with", "and", "plain", "the", "a", "an", "of", "some", "fresh", "homemade",
  "style", "little", "my", "ka", "ki", "ke", "wali", "wale", "waali",
]);

/** Serving words that are units, not foods ("ek katori dal" -> "dal"). */
const UNIT_WORDS = new Set([
  "katori", "glass", "cup", "plate", "bowl", "piece", "pieces", "tbsp",
  "tablespoon", "tsp", "teaspoon", "serving", "servings", "small", "medium", "large",
]);

/** Hindi/Hinglish number words, used for hints and stripped from names. */
const HINGLISH_NUMBERS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5,
  chhah: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
  aadha: 0.5, aadhi: 0.5, adha: 0.5,
};

/** Approximate household-unit volumes (ml) for unit conversion. */
const UNIT_VOLUME: Record<string, number> = {
  tsp: 5, tbsp: 15, katori: 150, glass: 200, cup: 240, bowl: 250,
};

/** Naive but safe de-plural: "rotis" -> "roti", "katoris" -> "katori". */
function depluralize(word: string): string {
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** Lowercase, drop punctuation/standalone digits/fillers/units, de-plural, tokenise. */
function normalizeTokens(input: string): string[] {
  const tokens = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0 && !/^\d+$/.test(token) && !FILLER_WORDS.has(token))
    .map(depluralize);
  const withoutUnits = tokens.filter((token) => !UNIT_WORDS.has(token) && !UNIT_WORDS.has(depluralize(token)));
  return withoutUnits.length > 0 ? withoutUnits : tokens;
}

/** Split a leading Hinglish number word: "do roti" -> { 2, [roti] }. */
function splitLeadingNumber(tokens: string[]): { quantity: number | null; rest: string[] } {
  if (tokens.length >= 2) {
    const value = HINGLISH_NUMBERS[tokens[0]];
    if (value !== undefined) return { quantity: value, rest: tokens.slice(1) };
  }
  return { quantity: null, rest: tokens };
}

/** Classic edit distance — inputs are short food names. */
function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const swap = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      diagonal = swap;
    }
  }
  return previous[b.length];
}

function editSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return 1 - levenshtein(a, b) / longest;
}

/**
 * Token-based similarity between a normalised query and a name/alias:
 * exact token matches count fully, close spellings (edit similarity >= 0.7,
 * e.g. "chapatti" ~ "chapati", "daal" ~ "dal") count at their similarity. If
 * every query token is covered the score is at least 0.65 (a subset match is
 * a real hint).
 */
function tokenScore(query: string[], candidate: string[]): number {
  if (query.length === 0 || candidate.length === 0) return 0;
  const candidateSet = new Set(candidate);
  let exact = 0;
  let fuzzyWeight = 0;
  let fuzzyCount = 0;
  for (const token of query) {
    if (candidateSet.has(token)) exact++;
    else {
      const similarity = Math.max(
        0,
        ...candidate.map((other) => editSimilarity(token, other))
      );
      if (similarity >= 0.7) {
        fuzzyWeight += similarity;
        fuzzyCount++;
      }
    }
  }
  if (exact + fuzzyCount === 0) return 0;

  const union = new Set([...query, ...candidate]).size;
  const shared = exact + fuzzyWeight;
  if (exact + fuzzyCount === query.length) {
    return Math.max(0.65, 0.65 + 0.35 * (shared / union));
  }
  return shared / union;
}

function sameTokens(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((token, index) => token === b[index]);
}

/** Match tiers for one food row: full name, name minus qualifiers, aliases. */
interface NameVariant {
  tokens: string[];
  weight: number;
}

function nameVariants(food: MatchFood): NameVariant[] {
  const variants: NameVariant[] = [{ tokens: normalizeTokens(food.name), weight: 1 }];
  // "Roti (whole wheat, medium)" — the parenthetical is a qualifier, so
  // "roti" alone should still match this food almost exactly.
  if (/\([^)]*\)/.test(food.name)) {
    const stripped = normalizeTokens(food.name.replace(/\([^)]*\)/g, " "));
    if (stripped.length > 0) variants.push({ tokens: stripped, weight: 0.95 });
  }
  for (const alias of food.aliases ?? []) {
    const tokens = normalizeTokens(alias);
    if (tokens.length > 0) variants.push({ tokens, weight: 0.9 });
  }
  return variants;
}

/**
 * Match a detected item name against the foods table (PRD 5.6 step 5):
 * 1. the model's food_id_candidate when it exists,
 * 2. exact (normalised) name, name-without-qualifiers, then alias,
 * 3. fuzzy token/spelling match above MATCH_THRESHOLD.
 * Best score wins; ties prefer the shorter (more generic) name.
 */
export function matchFoodItem(
  name: string,
  foods: MatchFood[],
  foodIdCandidate?: string | null
): FoodMatch | null {
  if (foodIdCandidate) {
    const byId = foods.find((food) => food.id === foodIdCandidate);
    if (byId) return { food: byId, score: 1, quantityHint: null };
  }

  let tokens = normalizeTokens(name);
  const split = splitLeadingNumber(tokens);
  let quantityHint: number | null = null;
  if (split.quantity !== null && split.rest.length > 0) {
    quantityHint = split.quantity;
    tokens = split.rest;
  }
  if (tokens.length === 0) return null;

  let best: FoodMatch | null = null;
  for (const food of foods) {
    // Personal dishes match eagerly (0.50); shared-DB rows keep the stricter
    // bar so global rows still only match on real similarity.
    const threshold = food.personal ? PERSONAL_MATCH_THRESHOLD : MATCH_THRESHOLD;
    for (const variant of nameVariants(food)) {
      const score = sameTokens(tokens, variant.tokens)
        ? variant.weight
        : tokenScore(tokens, variant.tokens);
      if (score < threshold) continue;
      if (
        !best ||
        score > best.score + 0.001 ||
        (Math.abs(score - best.score) <= 0.001 && food.name.length < best.food.name.length)
      ) {
        best = { food, score, quantityHint };
      }
    }
  }
  return best;
}

export interface ConvertedQuantity {
  quantity: number;
  converted: boolean;
  warning: string | null;
}

/**
 * Convert a detected quantity into the food's serving_unit (PRD 5.6):
 * volume units via approximate ml (1 cup = 240 ml, 1 katori = 150 ml, ...),
 * piece <-> roti counted 1:1 for breads. Anything else keeps the detected
 * quantity but flags it for the user to check.
 */
export function convertQuantity(
  quantity: number,
  fromUnit: string,
  food: MatchFood
): ConvertedQuantity {
  const from = fromUnit.trim().toLowerCase();
  const to = food.serving_unit.trim().toLowerCase();
  if (!from || from === to) return { quantity, converted: false, warning: null };

  if ((from === "piece" && to === "roti") || (from === "roti" && to === "piece")) {
    return { quantity, converted: true, warning: null };
  }

  const fromMl = UNIT_VOLUME[from];
  const toMl = UNIT_VOLUME[to];
  if (fromMl && toMl) {
    const raw = (quantity * fromMl) / toMl;
    // Never let rounding sink a real portion below half a serving.
    const converted = Math.max(0.5, roundToHalf(raw));
    return { quantity: converted, converted: true, warning: null };
  }

  return {
    quantity,
    converted: false,
    warning: `We read ${quantity} ${from}, but ${food.name} is counted per ${food.serving_unit} — please check the portion.`,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * The model's per-unit estimate, clamped to sane ranges so one crazy number
 * cannot poison a personal food row. `null` when nothing usable is present.
 */
function saneEstimate(
  estimate: DetectedItemInput["estimate"]
): ResolvedItem["estimate"] {
  if (!estimate) return null;
  const num = (value: unknown, max: number): number => {
    const parsed = typeof value === "number" && Number.isFinite(value) ? value : 0;
    return Math.max(0, Math.min(max, parsed));
  };
  const calories = num(estimate.calories, 3000);
  // Food must have some energy — otherwise there is nothing to save.
  if (calories <= 0) return null;
  return {
    calories: Math.round(calories),
    protein_g: round1(num(estimate.protein_g, 500)),
    carbs_g: round1(num(estimate.carbs_g, 500)),
    fat_g: round1(num(estimate.fat_g, 300)),
    fibre_g: round1(num(estimate.fibre_g, 200)),
  };
}

function saneQuantity(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(20, roundToHalf(value));
}

/**
 * Resolve a whole detected-items list against the foods table: match each
 * item, apply the Hinglish quantity hint when the model defaulted to 1,
 * convert units and compute nutrients from the DB row (never the model).
 */
export function resolveDetectedItems(
  items: DetectedItemInput[],
  foods: MatchFood[]
): ResolvedItem[] {
  return items.map((item) => {
    const confidence = clamp01(item.confidence ?? 0);
    const match = matchFoodItem(item.name, foods, item.food_id_candidate ?? null);

    if (!match) {
      return {
        detected_name: item.name.trim(),
        confidence,
        matched: false,
        match_score: null,
        food: null,
        quantity: saneQuantity(item.quantity),
        unit: item.unit.trim() || "piece",
        unit_converted: false,
        unit_warning: null,
        nutrients: null,
        estimate: saneEstimate(item.estimate),
      };
    }

    let quantity = saneQuantity(item.quantity);
    if (match.quantityHint !== null && quantity === 1) quantity = match.quantityHint;
    const converted = convertQuantity(quantity, item.unit, match.food);

    return {
      detected_name: item.name.trim(),
      confidence,
      matched: true,
      match_score: Math.round(match.score * 100) / 100,
      food: match.food,
      quantity: converted.quantity,
      unit: match.food.serving_unit,
      unit_converted: converted.converted,
      unit_warning: converted.warning,
      nutrients: itemNutrients(match.food, converted.quantity),
      estimate: null,
    };
  });
}

/** The food fields the confirm screen needs to recompute totals as the user edits. */
export interface ResponseFood {
  id: string;
  name: string;
  serving_unit: string;
  serving_grams: number | null;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface ResolvedItemResponse {
  detected_name: string;
  confidence: number;
  matched: boolean;
  match_score: number | null;
  food: ResponseFood | null;
  quantity: number;
  unit: string;
  unit_converted: boolean;
  unit_warning: string | null;
  nutrients: PlanItemNutrients | null;
}

/** Serialise a resolved item for the analyze / parse-text responses. */
export function toResolvedResponse(item: ResolvedItem): ResolvedItemResponse {
  const { food, ...rest } = item;
  return {
    ...rest,
    food: food
      ? {
          id: food.id,
          name: food.name,
          serving_unit: food.serving_unit,
          serving_grams: food.serving_grams,
          calories: food.calories,
          protein_g: food.protein_g,
          carbs_g: food.carbs_g,
          fat_g: food.fat_g,
          fibre_g: food.fibre_g,
        }
      : null,
  };
}
