"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, CircleSlashIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Track-it actions on a planned meal (Day 3 skip + Day 4 "I ate this"):
 * "I ate this" saves the planned meal into the day's food log (POST
 * /api/plan/meal/:id/eat) so the rings fill from the plan; "Skip" marks it
 * skipped (PATCH). Either way the server-rendered dashboard refreshes.
 */
export function MealActions({ mealId }: { mealId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"eat" | "skip" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: "eat" | "skip") {
    setError(null);
    setBusy(action);
    try {
      const response = await fetch(
        action === "eat" ? `/api/plan/meal/${mealId}/eat` : `/api/plan/meal/${mealId}`,
        {
          method: action === "eat" ? "POST" : "PATCH",
          ...(action === "skip"
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "skipped" }),
              }
            : {}),
        }
      );
      const json = (await response.json().catch(() => null)) as
        | { error?: string | null }
        | null;
      if (!response.ok || !json || json.error) {
        throw new Error(
          json?.error ??
            (action === "eat"
              ? "We couldn't log that meal. Please try again."
              : "We couldn't skip that meal. Please try again.")
        );
      }
      toast.success(
        action === "eat"
          ? "Meal logged — your rings are updated."
          : "Meal skipped for today."
      );
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Something went wrong.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <span className="flex items-center gap-1">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void run("eat")}
          disabled={busy !== null}
          aria-label="I ate this — log this planned meal as eaten"
        >
          <CheckIcon data-icon="inline-start" aria-hidden="true" />
          {busy === "eat" ? "Logging…" : "I ate this"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void run("skip")}
          disabled={busy !== null}
          aria-label="Skip this meal"
        >
          <CircleSlashIcon data-icon="inline-start" aria-hidden="true" />
          {busy === "skip" ? "Skipping…" : "Skip"}
        </Button>
      </span>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
