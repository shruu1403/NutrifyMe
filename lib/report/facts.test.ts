import { describe, expect, it } from "vitest";
import {
  buildDayFacts,
  buildWeekFacts,
  closeness,
  computeDayScore,
  detectPatterns,
  filterFixSuggestions,
  type FactDayInput,
  type FactItem,
} from "./facts";
import type { MealSlot } from "@/lib/ai/schemas";

// Fixtures mirror the seed foods (values per ONE serving_unit).
const roti: FactItem = {
  food_id: "f-roti",
  name: "Roti (whole wheat, medium)",
  quantity: 2,
  unit: "roti",
  calories: 240,
  protein_g: 7,
  carbs_g: 44,
  fat_g: 4,
  fibre_g: 6,
};

const dal: FactItem = {
  food_id: "f-dal",
  name: "Dal tadka",
  quantity: 1,
  unit: "katori",
  calories: 150,
  protein_g: 8,
  carbs_g: 20,
  fat_g: 3,
  fibre_g: 5,
};

const paneer: FactItem = {
  food_id: "f-paneer",
  name: "Matar paneer",
  quantity: 1,
  unit: "katori",
  calories: 230,
  protein_g: 12,
  carbs_g: 15,
  fat_g: 14,
  fibre_g: 3,
};

const TARGETS = { calories: 1510, protein_g: 100, carbs_g: 180, fat_g: 45, fibre_g: 25 };

function dayInput(overrides: Partial<FactDayInput> = {}): FactDayInput {
  return {
    date: "2026-11-06",
    targets: TARGETS,
    plannedMeals: [
      { slot: "breakfast", status: "eaten", items: [roti] },
      { slot: "lunch", status: "planned", items: [dal, paneer] },
      { slot: "dinner", status: "skipped", items: [dal] },
    ],
    logs: [{ slot: "breakfast", items: [roti] }],
    ...overrides,
  };
}

describe("closeness", () => {
  it("is 1 exactly on target", () => {
    expect(closeness(1510, 1510)).toBe(1);
  });

  it("scales linearly with distance", () => {
    expect(closeness(755, 1510)).toBeCloseTo(0.5);
  });

  it("never goes below 0", () => {
    expect(closeness(5000, 1510)).toBe(0);
    expect(closeness(0, 1510)).toBe(0);
  });

  it("treats zero target as on-target only at zero", () => {
    expect(closeness(0, 0)).toBe(1);
    expect(closeness(10, 0)).toBe(0);
  });
});

describe("computeDayScore", () => {
  const adherence = { plannedMeals: 3, eatenMeals: 3, skippedMeals: 0, unloggedMeals: 0, extraSlots: [] as MealSlot[] };

  it("is 100 for a perfectly on-target, fully adherent day", () => {
    const totals = { calories: 1510, protein_g: 100, carbs_g: 180, fat_g: 45, fibre_g: 25 };
    expect(computeDayScore(totals, TARGETS, adherence)).toBe(100);
  });

  it("is 0 when everything is far off", () => {
    const totals = { calories: 6000, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 };
    const nothingEaten = { ...adherence, eatenMeals: 0 };
    expect(computeDayScore(totals, TARGETS, nothingEaten)).toBe(0);
  });

  it("stays within 0-100 for mixed inputs", () => {
    const totals = { calories: 1695, protein_g: 70.8, carbs_g: 200, fat_g: 60, fibre_g: 10 };
    const score = computeDayScore(totals, TARGETS, { ...adherence, eatenMeals: 2 });
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it("drops when adherence drops", () => {
    const totals = { calories: 1510, protein_g: 100, carbs_g: 180, fat_g: 45, fibre_g: 25 };
    const full = computeDayScore(totals, TARGETS, adherence);
    const half = computeDayScore(totals, TARGETS, { ...adherence, eatenMeals: 1 });
    expect(half).toBeLessThan(full);
  });
});

describe("buildDayFacts", () => {
  it("computes totals from the logs only", () => {
    const facts = buildDayFacts(dayInput());
    expect(facts.totals.calories).toBe(240);
    expect(facts.totals.protein_g).toBe(7);
  });

  it("computes deltas against the targets", () => {
    const facts = buildDayFacts(dayInput());
    expect(facts.deltas.calories).toBe(240 - 1510);
    expect(facts.deltas.protein_g).toBe(7 - 100);
  });

  it("builds per-slot deviations only for logged slots", () => {
    const facts = buildDayFacts(
      dayInput({
        logs: [
          { slot: "breakfast", items: [roti] },
          { slot: "dinner", items: [dal] },
        ],
      })
    );
    expect(facts.slots.map((slot) => slot.slot).sort()).toEqual(["breakfast", "dinner"]);
    const dinner = facts.slots.find((slot) => slot.slot === "dinner");
    expect(dinner?.calories).toBe(150);
    // 3 planned slots → calorie share = 1510 / 3 ≈ 503
    expect(dinner?.calorieDelta).toBeLessThan(0);
  });

  it("counts adherence: eaten, skipped, unlogged, extra slots", () => {
    const facts = buildDayFacts(
      dayInput({
        plannedMeals: [
          { slot: "breakfast", status: "eaten", items: [roti] },
          { slot: "lunch", status: "skipped", items: [dal] },
          { slot: "dinner", status: "planned", items: [dal] },
        ],
        logs: [
          { slot: "breakfast", items: [roti] },
          { slot: "snack_pm", items: [paneer] },
        ],
      })
    );
    expect(facts.adherence).toEqual({
      plannedMeals: 3,
      eatenMeals: 1,
      skippedMeals: 1,
      unloggedMeals: 1,
      extraSlots: ["snack_pm"],
    });
  });

  it("flags a day without logs as not logged and scores it 0", () => {
    const facts = buildDayFacts(dayInput({ logs: [] }));
    expect(facts.logged).toBe(false);
    expect(facts.score).toBe(0);
  });

  it("keeps the user's confirmed conditions out of per-day facts", () => {
    const facts = buildDayFacts(dayInput());
    expect("conditions" in facts).toBe(false);
  });
});

describe("detectPatterns", () => {
  function patternDay(
    date: string,
    slot: MealSlot,
    calories: number,
    protein_g: number,
    plannedMeals: FactDayInput["plannedMeals"] = []
  ): FactDayInput {
    return {
      date,
      targets: TARGETS,
      plannedMeals,
      logs: [
        {
          slot,
          items: [
            {
              food_id: "x",
              name: "x",
              quantity: 1,
              unit: "katori",
              calories,
              protein_g,
              carbs_g: calories / 2,
              fat_g: calories / 10,
              fibre_g: 5,
            },
          ],
        },
      ],
    };
  }

  it("reports protein low at a slot repeated across days", () => {
    const days = [
      dayInput(),
      dayInput({ date: "2026-11-07" }),
    ];
    const built = days.map((input) => {
      const withSlot = {
        ...input,
        logs: [...input.logs, { slot: "breakfast" as MealSlot, items: [roti] }],
      };
      return buildDayFacts(withSlot);
    });
    const patterns = detectPatterns(built);
    expect(patterns.some((pattern) => pattern.includes("breakfast"))).toBe(true);
  });

  it("reports calories over target at dinner when it repeats", () => {
    // Breakfast + dinner planned (2 slots): dinner share = 755 kcal,
    // so a 1000 kcal dinner is over the 125% threshold (944).
    const planned = [
      { slot: "breakfast" as MealSlot, status: "planned" as const, items: [roti] },
      { slot: "dinner" as MealSlot, status: "planned" as const, items: [dal] },
    ];
    const heavy = buildDayFacts(
      patternDay("2026-11-06", "dinner", 1000, 30, planned)
    );
    const heavy2 = buildDayFacts(
      patternDay("2026-11-07", "dinner", 1000, 30, planned)
    );
    const patterns = detectPatterns([heavy, heavy2]);
    expect(patterns.some((pattern) => pattern.startsWith("Calories over target at dinner"))).toBe(true);
  });

  it("stays quiet with fewer than two logged days", () => {
    const one = buildDayFacts(patternDay("2026-11-06", "dinner", 900, 30));
    expect(detectPatterns([one])).toEqual([]);
  });

  it("reports whole-day over/under calorie patterns", () => {
    // 1710 kcal vs 1510 target = +13%, past the 8% tolerance.
    const over = buildDayFacts(
      dayInput({
        logs: [
          { slot: "lunch", items: [roti, dal, paneer, roti, dal, paneer, paneer, roti] },
        ],
      })
    );
    const patterns = detectPatterns([over, over]);
    expect(patterns.some((pattern) => pattern.startsWith("Calories over target on"))).toBe(true);
  });
});

describe("buildWeekFacts", () => {
  it("averages the logged days and skips unlogged ones", () => {
    const week = buildWeekFacts(
      [
        dayInput({ date: "2026-11-02" }),
        dayInput({ date: "2026-11-03", logs: [] }),
        dayInput({ date: "2026-11-04", logs: [{ slot: "lunch", items: [dal] }] }),
      ],
      ["Iron/Anaemia"]
    );
    expect(week.scope).toBe("week");
    expect(week.loggedDays).toBe(2);
    expect(week.conditions).toEqual(["Iron/Anaemia"]);
    expect(week.avgTotals.calories).toBe(Math.round((240 + 150) / 2));
    // Score is the mean of the logged days' scores.
    const logged = week.days.filter((day) => day.logged);
    expect(week.score).toBe(Math.round(logged.reduce((s, d) => s + d.score, 0) / logged.length));
  });

  it("is 0 with no logged days at all", () => {
    const week = buildWeekFacts(
      [dayInput({ date: "2026-11-02", logs: [] }), dayInput({ date: "2026-11-03", logs: [] })],
      []
    );
    expect(week.loggedDays).toBe(0);
    expect(week.score).toBe(0);
    expect(week.avgTotals.calories).toBe(0);
  });
});

describe("filterFixSuggestions", () => {
  const foods = [
    { name: "Matar paneer", aliases: ["paneer sabzi"] },
    { name: "Dal tadka", aliases: ["yellow dal"] },
    { name: "Ragi dosa", aliases: ["finger millet dosa"] },
  ];

  it("keeps fixes that name a known food or alias", () => {
    const kept = filterFixSuggestions(
      [
        { food_suggestion: "Add 1 katori dal tadka at lunch", reason: "protein" },
        { food_suggestion: "Have paneer sabzi at dinner", reason: "protein" },
        { food_suggestion: "Try ragi dosa for breakfast", reason: "iron" },
      ],
      foods
    );
    expect(kept).toHaveLength(3);
  });

  it("drops fixes that match no known food", () => {
    const kept = filterFixSuggestions(
      [
        { food_suggestion: "Eat a kale smoothie", reason: "iron" },
        { food_suggestion: "1 katori dal tadka", reason: "protein" },
      ],
      foods
    );
    expect(kept).toEqual([{ food_suggestion: "1 katori dal tadka", reason: "protein" }]);
  });
});
