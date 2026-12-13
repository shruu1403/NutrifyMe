import { describe, expect, it } from "vitest";
import { buildLogConfirmation, fallbackSlotByHour, looksLikeLogRequest } from "./log-intent";

describe("looksLikeLogRequest", () => {
  it("matches explicit logging language", () => {
    expect(looksLikeLogRequest("log this meal for today's dinner")).toBe(true);
    expect(looksLikeLogRequest("add it to my diary")).toBe(true);
    expect(looksLikeLogRequest("I ate 2 rotis, please record them")).toBe(true);
    expect(looksLikeLogRequest("track my lunch in the diary")).toBe(true);
    expect(looksLikeLogRequest("LOG THAT")).toBe(true);
  });

  it("ignores words that merely contain the trigger", () => {
    expect(looksLikeLogRequest("how do I login?")).toBe(false);
    expect(looksLikeLogRequest("what a dialogue we had")).toBe(false);
  });

  it("does not fire on plain advice questions", () => {
    expect(looksLikeLogRequest("what should I eat tonight to hit my protein?")).toBe(false);
    expect(looksLikeLogRequest("is paneer good for B12?")).toBe(false);
  });
});

describe("fallbackSlotByHour", () => {
  it("maps the day onto the five slots", () => {
    expect(fallbackSlotByHour(6)).toBe("breakfast");
    expect(fallbackSlotByHour(12)).toBe("snack_am");
    expect(fallbackSlotByHour(14)).toBe("lunch");
    expect(fallbackSlotByHour(18)).toBe("snack_pm");
    expect(fallbackSlotByHour(21)).toBe("dinner");
    expect(fallbackSlotByHour(2)).toBe("dinner");
    expect(fallbackSlotByHour(4)).toBe("dinner");
  });
});

describe("buildLogConfirmation", () => {
  const targets = { calories: 2000, protein_g: 90, carbs_g: 250, fat_g: 60, fibre_g: 30 };
  const todayTotals = { calories: 1200, protein_g: 50, carbs_g: 150, fat_g: 30, fibre_g: 18 };
  const mealTotals = { calories: 450, protein_g: 18.5, carbs_g: 78, fat_g: 8, fibre_g: 10 };

  it("lists items, totals and what is left for the day", () => {
    const text = buildLogConfirmation({
      slot: "dinner",
      items: [
        { name: "Roti", quantity: 2, unit: "roti" },
        { name: "Dal", quantity: 1, unit: "katori" },
      ],
      totals: mealTotals,
      unmatched: [],
      todayTotals: { ...todayTotals, calories: todayTotals.calories + mealTotals.calories },
      targets,
    });
    expect(text).toContain("today's Dinner: 2 Roti, Dal.");
    expect(text).toContain("450 kcal");
    expect(text).toContain("1,650 of your 2,000 kcal");
    expect(text).toContain("leaving about 350 kcal");
    expect(text).toContain("Home page");
    expect(text).not.toContain("couldn't match");
  });

  it("drops the leading 1 on single-serving items", () => {
    const text = buildLogConfirmation({
      slot: "lunch",
      items: [{ name: "Curd", quantity: 1, unit: "katori" }],
      totals: mealTotals,
      unmatched: [],
      todayTotals,
      targets,
    });
    expect(text).toContain("Curd");
    expect(text).not.toContain("1 katori Curd");
  });

  it("calls out unmatched dishes instead of guessing their numbers", () => {
    const text = buildLogConfirmation({
      slot: "dinner",
      items: [{ name: "Roti", quantity: 2, unit: "roti" }],
      totals: mealTotals,
      unmatched: ["Palak Paneer"],
      todayTotals,
      targets,
    });
    expect(text).toContain("couldn't match Palak Paneer");
    expect(text).toContain("didn't guess");
  });
});
