"use client";

import { useEffect, useState } from "react";
import { RefreshCwIcon, ShuffleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { PlanItemView } from "@/components/plan/plan-view";

/**
 * "Swap" bottom sheet (PRD 5.5, Day 4): asks POST /api/plan/swap for 3
 * AI alternatives, shows them as cards (items, portions, kcal, P/C/F) and
 * hands the picked one's items back to the plan view, which PATCHes the meal.
 */

interface Alternative {
  note: string;
  items: PlanItemView[];
  totals: { calories: number; protein_g: number; carbs_g: number; fat_g: number };
}

export function SwapSheet({
  mealId,
  mealLabel,
  onPick,
  onClose,
}: {
  mealId: string;
  mealLabel: string;
  onPick: (items: { food_id: string; quantity: number }[], note: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [alternatives, setAlternatives] = useState<Alternative[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/plan/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meal_id: mealId }),
    })
      .then(async (response) => {
        const json = (await response.json().catch(() => null)) as
          | {
              data?: {
                alternatives: {
                  note: string;
                  items: PlanItemView[];
                  totals: Alternative["totals"];
                }[];
              };
              error?: string | null;
            }
          | null;
        if (!response.ok || !json || json.error || !json.data) {
          throw new Error(json?.error ?? "We couldn't think of alternatives. Please try again.");
        }
        return json.data.alternatives;
      })
      .then((loaded) => {
        if (cancelled) return;
        setAlternatives(loaded);
        setError(null);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mealId, reloadKey]);

  async function pick(alternative: Alternative) {
    setPicking(alternative.items.map((item) => item.food_id).join("|"));
    const ok = await onPick(
      alternative.items.map((item) => ({ food_id: item.food_id, quantity: item.quantity })),
      alternative.note
    );
    setPicking(null);
    if (ok) onClose();
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="max-h-[85svh] gap-0 overflow-y-auto rounded-t-2xl">
        <SheetHeader className="pb-2">
          <SheetTitle>Swap {mealLabel}</SheetTitle>
          <SheetDescription>
            Three alternatives with a similar calorie and protein contribution.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-6">
          {loading && (
            <div className="flex flex-col gap-2" role="status" aria-label="Thinking of alternatives">
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <ShuffleIcon className="size-4 animate-pulse" />
                Thinking of alternatives…
              </p>
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          )}

          {!loading && error && (
            <div className="flex flex-col gap-2">
              <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    setReloadKey((key) => key + 1);
                  }}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  Try again
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {!loading && !error && alternatives && alternatives.length === 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                No alternatives came back this time.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    setReloadKey((key) => key + 1);
                  }}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  Try again
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {!loading && !error &&
            alternatives?.map((alternative) => {
              const key = alternative.items.map((item) => item.food_id).join("|");
              return (
                <div key={key} className="rounded-lg border p-3">
                  <p className="text-sm font-medium">{alternative.note}</p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {alternative.items.map((item) => (
                      <li key={`${item.food_id}-${item.quantity}`} className="text-sm">
                        <span className="font-medium">
                          {item.quantity} {item.unit}
                        </span>
                        <span className="text-muted-foreground"> — {item.name}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                    {alternative.totals.calories} kcal · P {alternative.totals.protein_g} g · C{" "}
                    {alternative.totals.carbs_g} g · F {alternative.totals.fat_g} g
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    className="mt-2"
                    disabled={picking !== null}
                    onClick={() => void pick(alternative)}
                  >
                    {picking === key ? "Swapping…" : "Use this meal"}
                  </Button>
                </div>
              );
            })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
