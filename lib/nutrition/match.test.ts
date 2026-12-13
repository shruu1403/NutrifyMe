import { describe, expect, it } from "vitest";
import {
  convertQuantity,
  matchFoodItem,
  resolveDetectedItems,
  type MatchFood,
} from "./match";
import { sumNutrients } from "./totals";

// Fixtures mirror the seed rows (values per ONE serving_unit).
const roti: MatchFood = {
  id: "f-roti",
  name: "Roti (whole wheat, medium)",
  aliases: ["phulka", "chapati"],
  serving_unit: "roti",
  serving_grams: 40,
  calories: 120,
  protein_g: 3.5,
  carbs_g: 22,
  fat_g: 2.0,
  fibre_g: 3.0,
};

const dal: MatchFood = {
  id: "f-dal",
  name: "Dal tadka",
  aliases: ["yellow dal", "toor dal tadka"],
  serving_unit: "katori",
  serving_grams: 150,
  calories: 150,
  protein_g: 7.0,
  carbs_g: 20,
  fat_g: 4.5,
  fibre_g: 4.0,
};

const curd: MatchFood = {
  id: "f-curd",
  name: "Curd (dahi)",
  aliases: ["dahi", "yogurt", "thayir"],
  serving_unit: "katori",
  serving_grams: 100,
  calories: 60,
  protein_g: 3.5,
  carbs_g: 4.5,
  fat_g: 3.0,
  fibre_g: 0,
};

const alooParatha: MatchFood = {
  id: "f-aloo-paratha",
  name: "Aloo paratha",
  aliases: ["aloo ka paratha", "potato paratha"],
  serving_unit: "piece",
  serving_grams: 100,
  calories: 290,
  protein_g: 6.5,
  carbs_g: 40,
  fat_g: 11,
  fibre_g: 3.5,
};

const pizza: MatchFood = {
  id: "f-pizza",
  name: "Pizza (veggie, 1 slice)",
  aliases: [],
  serving_unit: "piece",
  serving_grams: 100,
  calories: 250,
  protein_g: 10,
  carbs_g: 30,
  fat_g: 9,
  fibre_g: 2,
};

const FOODS = [roti, dal, curd, alooParatha, pizza];

describe("matchFoodItem — exact matches", () => {
  it("matches a full food name exactly (score 1)", () => {
    const match = matchFoodItem("Dal tadka", FOODS);
    expect(match?.food.id).toBe(dal.id);
    expect(match?.score).toBe(1);
  });

  it("is case-insensitive", () => {
    expect(matchFoodItem("DAL TADKA", FOODS)?.food.id).toBe(dal.id);
  });

  it("matches a name ignoring parenthetical qualifiers", () => {
    const match = matchFoodItem("roti", FOODS);
    expect(match?.food.id).toBe(roti.id);
    expect(match?.score).toBeGreaterThanOrEqual(0.95);
  });

  it("prefers the food_id_candidate when it exists", () => {
    const match = matchFoodItem("something odd", FOODS, curd.id);
    expect(match?.food.id).toBe(curd.id);
    expect(match?.score).toBe(1);
  });

  it("ignores a food_id_candidate that is not in the list", () => {
    const match = matchFoodItem("dal tadka", FOODS, "not-a-known-id");
    expect(match?.food.id).toBe(dal.id);
  });
});

describe("matchFoodItem — alias matches", () => {
  it("matches Hinglish aliases like 'dahi'", () => {
    const match = matchFoodItem("dahi", FOODS);
    expect(match?.food.id).toBe(curd.id);
    expect(match?.score).toBe(0.9);
  });

  it("matches 'chapati' to roti via alias", () => {
    expect(matchFoodItem("chapati", FOODS)?.food.id).toBe(roti.id);
  });

  it("strips filler words and Hindi connectors from aliases ('aloo ka paratha')", () => {
    const match = matchFoodItem("aloo paratha", FOODS);
    expect(match?.food.id).toBe(alooParatha.id);
    expect(match?.score).toBeGreaterThanOrEqual(0.9);
  });
});

describe("matchFoodItem — Hinglish quantity words", () => {
  it("'do roti' matches roti and hints quantity 2", () => {
    const match = matchFoodItem("do roti", FOODS);
    expect(match?.food.id).toBe(roti.id);
    expect(match?.quantityHint).toBe(2);
  });

  it("'ek katori dal' matches dal and hints quantity 1", () => {
    const match = matchFoodItem("ek katori dal", FOODS);
    expect(match?.food.id).toBe(dal.id);
    expect(match?.quantityHint).toBe(1);
  });

  it("does not treat a number word as the whole name ('dahi' is not a number)", () => {
    expect(matchFoodItem("dahi", FOODS)?.quantityHint).toBeNull();
  });
});

describe("matchFoodItem — fuzzy matches", () => {
  it("matches misspellings like 'chapatti' (edit distance 1)", () => {
    const match = matchFoodItem("chapatti", FOODS);
    expect(match?.food.id).toBe(roti.id);
    expect(match?.score).toBeGreaterThanOrEqual(0.55);
  });

  it("matches 'daal tadka' (spelling variant) to dal tadka", () => {
    expect(matchFoodItem("daal tadka", FOODS)?.food.id).toBe(dal.id);
  });

  it("matches 'yogurt' to curd via alias", () => {
    expect(matchFoodItem("yogurt", FOODS)?.food.id).toBe(curd.id);
  });

  it("returns null when nothing is similar enough", () => {
    expect(matchFoodItem("chocolate cake", FOODS)).toBeNull();
    expect(matchFoodItem("sushi platter", FOODS)).toBeNull();
  });

  it("returns null for empty or filler-only names", () => {
    expect(matchFoodItem("", FOODS)).toBeNull();
    expect(matchFoodItem("   ", FOODS)).toBeNull();
    expect(matchFoodItem("with plain", FOODS)).toBeNull();
  });
});

describe("matchFoodItem — personal foods match eagerly", () => {
  const personalFruit: MatchFood = {
    id: "u-fruit",
    name: "fruit",
    aliases: [],
    serving_unit: "plate",
    serving_grams: null,
    calories: 90,
    protein_g: 1,
    carbs_g: 20,
    fat_g: 0.5,
    fibre_g: 3,
    personal: true,
  };

  it("matches the user's saved one-word dish against a renamed detection", () => {
    // The model calls the same dish "Mixed Fruits" this time.
    const match = matchFoodItem("Mixed Fruits", [personalFruit, ...FOODS]);
    expect(match?.food.id).toBe(personalFruit.id);
    expect(match?.score).toBeGreaterThanOrEqual(0.5);
  });

  it("does NOT lower the bar for shared-DB rows", () => {
    // "fruit" is a 0.5-ish partial for global rows — still rejected there.
    expect(matchFoodItem("fruit", FOODS)).toBeNull();
  });
});

describe("convertQuantity — unit handling", () => {
  it("keeps quantity when units already match", () => {
    const result = convertQuantity(2, "roti", roti);
    expect(result).toEqual({ quantity: 2, converted: false, warning: null });
  });

  it("converts cup to katori by volume (240/150 ml)", () => {
    expect(convertQuantity(1, "cup", dal)).toEqual({ quantity: 1.5, converted: true, warning: null });
  });

  it("converts tbsp to katori with a half-step minimum", () => {
    // 2 tbsp = 30 ml -> 0.2 katori -> clamped to 0.5
    expect(convertQuantity(2, "tbsp", dal).quantity).toBe(0.5);
  });

  it("treats piece and roti as 1:1 for breads", () => {
    expect(convertQuantity(2, "piece", roti)).toEqual({ quantity: 2, converted: true, warning: null });
    expect(convertQuantity(3, "roti", alooParatha).quantity).toBe(3);
  });

  it("flags unconvertible units for the user instead of guessing", () => {
    const result = convertQuantity(1, "plate", dal);
    expect(result.converted).toBe(false);
    expect(result.quantity).toBe(1);
    expect(result.warning).toContain("katori");
  });
});

describe("resolveDetectedItems — nutrients and log totals", () => {
  it("computes nutrients from the matched food, not the model", () => {
    const [item] = resolveDetectedItems(
      [{ name: "roti", quantity: 2, unit: "roti", confidence: 0.9 }],
      FOODS
    );
    expect(item.matched).toBe(true);
    expect(item.food?.id).toBe(roti.id);
    expect(item.nutrients?.calories).toBe(240);
    expect(item.nutrients?.protein_g).toBe(7);
  });

  it("uses the Hinglish hint when the model defaulted to 1 ('do roti')", () => {
    const [item] = resolveDetectedItems(
      [{ name: "do roti", quantity: 1, unit: "roti", confidence: 0.8 }],
      FOODS
    );
    expect(item.quantity).toBe(2);
    expect(item.nutrients?.calories).toBe(240);
  });

  it("converts units before computing nutrients (1 cup dal = 1.5 katori)", () => {
    const [item] = resolveDetectedItems(
      [{ name: "dal tadka", quantity: 1, unit: "cup", confidence: 0.9 }],
      FOODS
    );
    expect(item.quantity).toBe(1.5);
    expect(item.unit).toBe("katori");
    expect(item.nutrients?.calories).toBe(225);
  });

  it("returns unmatched items with matched: false and no nutrients", () => {
    const [item] = resolveDetectedItems(
      [{ name: "chocolate cake", quantity: 1, unit: "piece", confidence: 0.7 }],
      FOODS
    );
    expect(item.matched).toBe(false);
    expect(item.food).toBeNull();
    expect(item.nutrients).toBeNull();
  });

  it("sanitises junk quantities and confidences", () => {
    const [item] = resolveDetectedItems(
      [{ name: "roti", quantity: -5, unit: "roti", confidence: 5 }],
      FOODS
    );
    expect(item.quantity).toBeGreaterThan(0);
    expect(item.confidence).toBeLessThanOrEqual(1);
  });

  it("sums a whole detected thali into log totals", () => {
    const resolved = resolveDetectedItems(
      [
        { name: "do roti", quantity: 2, unit: "roti", confidence: 0.9 },
        { name: "dal tadka", quantity: 1, unit: "katori", confidence: 0.85 },
        { name: "dahi", quantity: 1, unit: "katori", confidence: 0.8 },
        { name: "chocolate cake", quantity: 1, unit: "piece", confidence: 0.5 },
      ],
      FOODS
    );
    const totals = sumNutrients(
      resolved.flatMap((item) => (item.nutrients ? [item.nutrients] : []))
    );
    // 2 roti (240) + 1 katori dal (150) + 1 katori curd (60) = 450
    expect(totals.calories).toBe(450);
    expect(totals.protein_g).toBeCloseTo(17.5); // 7 + 7 + 3.5
    expect(totals.carbs_g).toBeCloseTo(68.5); // 44 + 20 + 4.5
    expect(totals.fat_g).toBeCloseTo(11.5); // 4 + 4.5 + 3
  });
});
