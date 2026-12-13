"use client";

import { useEffect, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Reusable debounced food search (PRD 5.5 add food / Day 2 disliked-foods
 * picker). Calls GET /api/foods/search and hands the picked food to onSelect.
 */

export interface FoodSearchItem {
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

type Status = "idle" | "loading" | "done" | "error";

type Creating = "idle" | "busy" | "error";

export function FoodSearch({
  onSelect,
  placeholder = "Search foods, e.g. paneer",
  hintText,
  addCustomLabel,
  onAddCustom,
}: {
  onSelect: (food: FoodSearchItem) => void;
  placeholder?: string;
  /** Extra help text under the box, e.g. what picking a food does. */
  hintText?: string;
  /** When set (and no results), offers to add the typed name as a new food. */
  addCustomLabel?: (name: string) => string;
  /** Creates the food (e.g. AI-estimated personal food); resolves to the row. */
  onAddCustom?: (name: string) => Promise<FoodSearchItem>;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [results, setResults] = useState<FoodSearchItem[]>([]);
  const [searched, setSearched] = useState("");
  const [creating, setCreating] = useState<Creating>("idle");

  useEffect(() => {
    const term = query.trim();
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      if (term.length < 2) {
        setStatus("idle");
        setResults([]);
        return;
      }

      setStatus("loading");
      try {
        const response = await fetch(
          `/api/foods/search?q=${encodeURIComponent(term)}&limit=10`,
          { signal: controller.signal }
        );
        const json = (await response.json().catch(() => null)) as
          | { data?: { foods?: FoodSearchItem[] }; error?: string | null }
          | null;
        if (!response.ok || !json || json.error) {
          throw new Error(json?.error ?? "Search failed");
        }
        setResults(json.data?.foods ?? []);
        setSearched(term);
        setStatus("done");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setStatus("error");
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const [createError, setCreateError] = useState<string | null>(null);

  async function addCustom() {
    const name = query.trim();
    if (!onAddCustom || name.length < 2) return;
    setCreating("busy");
    setCreateError(null);
    try {
      const food = await onAddCustom(name);
      setCreating("idle");
      setQuery("");
      onSelect(food);
    } catch (error) {
      setCreating("error");
      setCreateError(
        error instanceof Error && error.message
          ? error.message
          : "We couldn't add that food. Please try again."
      );
    }
  }

  return (
    <div className="flex flex-col gap-2" role="search">
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
          className="pl-9"
          aria-label="Search foods"
        />
      </div>

      {hintText && status === "idle" && (
        <p className="text-xs text-muted-foreground">{hintText}</p>
      )}
      {status === "loading" && (
        <p className="px-1 text-xs text-muted-foreground">Searching…</p>
      )}
      {status === "error" && (
        <p role="alert" className="px-1 text-xs text-destructive">
          We couldn&apos;t search right now — check your connection and type again.
        </p>
      )}
      {status === "done" && results.length === 0 && (
        <div className="flex flex-col gap-1.5 px-1">
          <p className="text-xs text-muted-foreground">
            No match for &ldquo;{searched}&rdquo;. Try another spelling.
          </p>
          {onAddCustom && addCustomLabel && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => void addCustom()}
                disabled={creating === "busy" || searched.trim().length < 2}
              >
                {creating === "busy" ? "Working…" : addCustomLabel(searched)}
              </Button>
              {createError && (
                <p role="alert" className="text-xs text-destructive">
                  {createError}
                </p>
              )}
            </>
          )}
        </div>
      )}
      {status === "done" && results.length > 0 && (
        <ul className="max-h-56 overflow-y-auto rounded-xl border-2 border-foreground/15 bg-card shadow-[2px_2px_0_0_var(--foreground)]">
          {results.map((food) => (
            <li key={food.id} className="border-b-2 border-border/60 last:border-b-0">
              <button
                type="button"
                onClick={() => onSelect(food)}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-secondary/20"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{food.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    1 {food.serving_unit}
                    {food.serving_grams ? ` (${food.serving_grams} g)` : ""}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                  {Math.round(food.calories)} kcal
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
