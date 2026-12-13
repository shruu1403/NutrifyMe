import { sumNutrients, type NutrientTotals } from "@/lib/nutrition/totals";
import { MEAL_SLOTS, type MealSlot } from "@/lib/ai/schemas";

/**
 * Report facts (PRD 5.7 / 10.4): every number the report writer is allowed to
 * use, computed here in code from the user's plan and logs — the LLM never
 * computes or invents nutrition numbers. Pure functions, unit-tested.
 */

export interface FactTargets {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

/** One logged or planned item — the exact shape stored in plan_meals/logs. */
export interface FactItem {
  food_id: string;
  name: string;
  quantity: number;
  unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface FactMeal {
  slot: MealSlot;
  status: "planned" | "eaten" | "skipped";
  items: FactItem[];
}

export interface FactLog {
  slot: MealSlot;
  items: FactItem[];
}

/** One day's raw inputs: what was planned, what was actually logged. */
export interface FactDayInput {
  date: string;
  targets: FactTargets;
  plannedMeals: FactMeal[];
  logs: FactLog[];
}

export interface SlotDeviation {
  slot: MealSlot;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  /** Logged minus the per-slot share of the day's target (negative = under). */
  calorieDelta: number;
  proteinDelta: number;
}

/** Planned vs actually eaten for one day (PRD 5.7 plan adherence). */
export interface DayAdherence {
  plannedMeals: number;
  eatenMeals: number;
  skippedMeals: number;
  /** Still "planned" — neither eaten nor explicitly skipped. */
  unloggedMeals: number;
  /** Slots the user logged with no matching planned meal. */
  extraSlots: MealSlot[];
}

export interface DayFacts {
  date: string;
  totals: NutrientTotals;
  targets: FactTargets;
  /** Logged minus target per nutrient (negative = under target). */
  deltas: { calories: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number };
  slots: SlotDeviation[];
  adherence: DayAdherence;
  /** How many meal slots the day's plan uses — the base for per-slot shares. */
  plannedSlots: number;
  /** 0-100, computed in code (PRD 5.7) — the model only explains it. */
  score: number;
  /** False when the day has no logs at all; excluded from week averages. */
  logged: boolean;
}

export interface WeekFacts {
  scope: "week";
  conditions: string[];
  targets: FactTargets;
  days: DayFacts[];
  loggedDays: number;
  avgTotals: NutrientTotals;
  /** Human-readable repeated patterns, e.g. "Protein low at breakfast on 4 of 7 days". */
  patterns: string[];
  score: number;
}

export interface DayReportFacts {
  scope: "day";
  date: string;
  conditions: string[];
  day: DayFacts;
}

/** How far a value sits from its target as 0..1 (1 = exactly on target). */
export function closeness(value: number, target: number): number {
  if (target <= 0) return value <= 0 ? 1 : 0;
  return Math.max(0, 1 - Math.abs(value - target) / target);
}

/** Adherence ratio for one day: eaten/planned (0.75 when there was no plan). */
function adherenceScore(adherence: DayAdherence): number {
  if (adherence.plannedMeals > 0) return adherence.eatenMeals / adherence.plannedMeals;
  // No plan for the day: logging at all is still decent adherence.
  return adherence.extraSlots.length > 0 ? 0.75 : 0;
}

/** Per-day slot shares used by pattern detection (targets split across slots). */
function slotShares(targets: FactTargets, plannedSlots: MealSlot[]): { calories: number; protein_g: number } {
  const count = Math.max(1, plannedSlots.length);
  return { calories: targets.calories / count, protein_g: targets.protein_g / count };
}

/**
 * The 0-100 day score (PRD 5.7): weighted mix of calorie closeness (35%),
 * macro closeness (protein 20%, carbs 10%, fat 10%, fibre 5%) and plan
 * adherence (20%). Deterministic, in code — never from the model.
 */
export function computeDayScore(
  totals: NutrientTotals,
  targets: FactTargets,
  adherence: DayAdherence
): number {
  const weighted =
    0.35 * closeness(totals.calories, targets.calories) +
    0.2 * closeness(totals.protein_g, targets.protein_g) +
    0.1 * closeness(totals.carbs_g, targets.carbs_g) +
    0.1 * closeness(totals.fat_g, targets.fat_g) +
    0.05 * closeness(totals.fibre_g, targets.fibre_g) +
    0.2 * adherenceScore(adherence);
  return Math.round(100 * weighted);
}

/** Build one day's facts (PRD 5.7): totals, per-slot deviations, adherence. */
export function buildDayFacts(input: FactDayInput): DayFacts {
  const loggedItems = input.logs.flatMap((log) => log.items);
  const logged = loggedItems.length > 0;
  const totals = sumNutrients(loggedItems);

  const plannedSlots = [...new Set(input.plannedMeals.map((meal) => meal.slot))];
  const loggedSlots = new Set(input.logs.map((log) => log.slot));
  const shares = slotShares(input.targets, plannedSlots.length > 0 ? plannedSlots : [...loggedSlots]);

  const slots: SlotDeviation[] = MEAL_SLOTS.filter((slot) => loggedSlots.has(slot)).map((slot) => {
    const slotTotals = sumNutrients(
      input.logs.filter((log) => log.slot === slot).flatMap((log) => log.items)
    );
    return {
      slot,
      calories: slotTotals.calories,
      protein_g: slotTotals.protein_g,
      carbs_g: slotTotals.carbs_g,
      fat_g: slotTotals.fat_g,
      fibre_g: slotTotals.fibre_g,
      calorieDelta: slotTotals.calories - shares.calories,
      proteinDelta: slotTotals.protein_g - shares.protein_g,
    };
  });

  const plannedBySlot = new Map(input.plannedMeals.map((meal) => [meal.slot, meal]));
  const adherence: DayAdherence = {
    plannedMeals: input.plannedMeals.length,
    eatenMeals: input.plannedMeals.filter((meal) => meal.status === "eaten").length,
    skippedMeals: input.plannedMeals.filter((meal) => meal.status === "skipped").length,
    unloggedMeals: input.plannedMeals.filter((meal) => meal.status === "planned").length,
    extraSlots: [...loggedSlots].filter((slot) => !plannedBySlot.has(slot)),
  };

  return {
    date: input.date,
    totals,
    targets: input.targets,
    deltas: {
      calories: totals.calories - input.targets.calories,
      protein_g: totals.protein_g - input.targets.protein_g,
      carbs_g: totals.carbs_g - input.targets.carbs_g,
      fat_g: totals.fat_g - input.targets.fat_g,
      fibre_g: totals.fibre_g - input.targets.fibre_g,
    },
    slots,
    adherence,
    plannedSlots:
      plannedSlots.length > 0 ? plannedSlots.length : Math.max(1, loggedSlots.size),
    score: logged ? computeDayScore(totals, input.targets, adherence) : 0,
    logged,
  };
}

/** Calorie deviation beyond the plan generator's 8% tolerance counts as "off". */
const CALORIE_TOLERANCE = 0.08;
/** A slot whose protein is under 60% of its share is "protein low" that day. */
const SLOT_PROTEIN_LOW = 0.6;
/** A slot whose calories exceed 125% of its share is "over" that day. */
const SLOT_CALORIE_OVER = 1.25;
/** A repeated pattern needs at least this many occurrences to be reported. */
const MIN_PATTERN_COUNT = 2;

/**
 * Repeated patterns across the week's logged days (PRD 5.7): per-slot protein
 * lows and calorie overshoots, plus whole-day under/over counts. Pure.
 */
export function detectPatterns(days: DayFacts[]): string[] {
  const logged = days.filter((day) => day.logged);
  const patterns: string[] = [];
  if (logged.length < MIN_PATTERN_COUNT) return patterns;

  const overCalories = logged.filter(
    (day) => day.deltas.calories > day.targets.calories * CALORIE_TOLERANCE
  ).length;
  const underCalories = logged.filter(
    (day) => -day.deltas.calories > day.targets.calories * CALORIE_TOLERANCE
  ).length;
  const underProtein = logged.filter(
    (day) => -day.deltas.protein_g > day.targets.protein_g * 0.15
  ).length;

  if (overCalories >= MIN_PATTERN_COUNT) {
    patterns.push(`Calories over target on ${overCalories} of ${logged.length} logged days.`);
  }
  if (underCalories >= MIN_PATTERN_COUNT) {
    patterns.push(`Calories under target on ${underCalories} of ${logged.length} logged days.`);
  }
  if (underProtein >= MIN_PATTERN_COUNT) {
    patterns.push(`Protein under target on ${underProtein} of ${logged.length} logged days.`);
  }

  for (const slot of MEAL_SLOTS) {
    const slotDays = logged.filter((day) =>
      day.slots.some((deviation) => deviation.slot === slot)
    );
    if (slotDays.length < MIN_PATTERN_COUNT) continue;
    // Per-slot shares: the day's planned slot count (the plan's structure),
    // falling back to how many slots that day logged.
    const slotCount = slotDays[0].plannedSlots || Math.max(1, daySlots(slotDays[0]).size);
    const shareCalories = slotDays[0].targets.calories / slotCount;
    const shareProtein = slotDays[0].targets.protein_g / slotCount;
    const proteinLow = slotDays.filter((day) => {
      const deviation = day.slots.find((slotDeviation) => slotDeviation.slot === slot);
      return deviation ? deviation.protein_g < shareProtein * SLOT_PROTEIN_LOW : false;
    }).length;
    const caloriesOver = slotDays.filter((day) => {
      const deviation = day.slots.find((slotDeviation) => slotDeviation.slot === slot);
      return deviation ? deviation.calories > shareCalories * SLOT_CALORIE_OVER : false;
    }).length;
    const slotName = slot.replace("_", " ");
    if (proteinLow >= MIN_PATTERN_COUNT) {
      patterns.push(`Protein low at ${slotName} on ${proteinLow} of ${slotDays.length} days.`);
    }
    if (caloriesOver >= MIN_PATTERN_COUNT) {
      patterns.push(`Calories over target at ${slotName} on ${caloriesOver} of ${slotDays.length} days.`);
    }
  }
  return patterns;
}

function daySlots(day: DayFacts): Set<MealSlot> {
  return new Set(day.slots.map((slot) => slot.slot));
}

/** Build the full week facts payload (PRD 5.7): day facts + averages + patterns. */
export function buildWeekFacts(
  inputs: FactDayInput[],
  conditions: string[]
): WeekFacts {
  const days = inputs.map(buildDayFacts);
  const logged = days.filter((day) => day.logged);
  const sumTotals: NutrientTotals = {
    calories: logged.reduce((sum, day) => sum + day.totals.calories, 0),
    protein_g: logged.reduce((sum, day) => sum + day.totals.protein_g, 0),
    carbs_g: logged.reduce((sum, day) => sum + day.totals.carbs_g, 0),
    fat_g: logged.reduce((sum, day) => sum + day.totals.fat_g, 0),
    fibre_g: logged.reduce((sum, day) => sum + day.totals.fibre_g, 0),
  };
  const divide = (value: number) =>
    logged.length > 0 ? Math.round((value / logged.length) * 10) / 10 : 0;
  const avgTotals: NutrientTotals = {
    calories: Math.round(divide(sumTotals.calories)),
    protein_g: divide(sumTotals.protein_g),
    carbs_g: divide(sumTotals.carbs_g),
    fat_g: divide(sumTotals.fat_g),
    fibre_g: divide(sumTotals.fibre_g),
  };
  const targets = days[0]?.targets ?? { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 };
  return {
    scope: "week",
    conditions,
    targets,
    days,
    loggedDays: logged.length,
    avgTotals,
    patterns: detectPatterns(days),
    score:
      logged.length > 0
        ? Math.round(logged.reduce((sum, day) => sum + day.score, 0) / logged.length)
        : 0,
  };
}

/**
 * Fix suggestions must be real foods the user's diet allows (PRD 5.7 / task
 * spec): a suggestion that matches no known food name or alias is dropped.
 * Pure so it stays testable; the route passes the diet-allowed food list.
 */
export function filterFixSuggestions<T extends { name: string; aliases: string[] | null }>(
  fixes: { food_suggestion: string; reason: string }[],
  foods: T[]
): { food_suggestion: string; reason: string }[] {
  const names = foods.map((food) => ({
    label: food.name.toLowerCase(),
    aliases: (food.aliases ?? []).map((alias) => alias.toLowerCase()).filter(Boolean),
  }));
  return fixes.filter((fix) => {
    const suggestion = fix.food_suggestion.toLowerCase();
    return names.some(
      (food) =>
        suggestion.includes(food.label) ||
        food.label.includes(suggestion) ||
        food.aliases.some(
          (alias) =>
            alias.length > 3 && (suggestion.includes(alias) || alias.includes(suggestion))
        )
    );
  });
}
