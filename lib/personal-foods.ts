import type { FoodSearchItem } from "@/components/FoodSearch";

/**
 * Client helpers for the manual-food flow (Day 4): when a typed food isn't in
 * the shared database, the user can still add it — POST /api/user-foods asks
 * the AI for a per-serving estimate and saves the dish to the user's personal
 * list, so it shows up in future searches automatically (same flow as the
 * snap/type confirm screen, PRD 5.6).
 */

/** Button label offered under empty search results. */
export function personalFoodLabel(name: string): string {
  return `Add “${name}” as a new food`;
}

/** Create the personal food (AI-estimated nutrients); resolves to the saved row. */
export async function createPersonalFood(name: string): Promise<FoodSearchItem> {
  const response = await fetch("/api/user-foods", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const json = (await response.json().catch(() => null)) as
    | { data?: FoodSearchItem; error?: string | null }
    | null;
  if (!response.ok || !json || json.error || !json.data) {
    throw new Error(json?.error ?? "We couldn't add that food. Please try again.");
  }
  return json.data;
}
