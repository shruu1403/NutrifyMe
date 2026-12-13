"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/**
 * "Generate my plan" (PRD 5.4 step 4): calls POST /api/plan/generate, shows a
 * progress state while the AI builds the week, then goes to the dashboard.
 * Failures show a friendly message and keep the button clickable to retry.
 */
export function GeneratePlanButton({ label = "Generate my plan" }: { label?: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function generatePlan() {
    setStatus("loading");
    setError(null);
    try {
      const response = await fetch("/api/plan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "week" }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: unknown;
        error?: string | null;
      } | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "We couldn't generate your plan right now. Please try again.");
      }
      router.push("/dashboard");
      router.refresh();
    } catch (caught) {
      setStatus("error");
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : "We couldn't generate your plan right now. Please try again."
      );
    }
  }

  const loading = status === "loading";

  return (
    <div className="flex w-full flex-col items-center gap-2 sm:w-auto">
      <Button size="lg" className="w-full sm:w-auto" onClick={generatePlan} disabled={loading}>
        {loading ? (
          <span className="flex items-center gap-2">
            <span
              aria-hidden
              className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
            Building your plan...
          </span>
        ) : (
          label
        )}
      </Button>
      {error ? (
        <p role="alert" className="text-center text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {loading ? "This usually takes 10–20 seconds." : "7 days of Indian meals, tuned to your targets."}
        </p>
      )}
    </div>
  );
}
