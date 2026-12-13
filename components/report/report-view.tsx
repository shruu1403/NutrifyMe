"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2Icon,
  LightbulbIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { ScoreRing } from "@/components/report/score-ring";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays } from "@/lib/dates";

/**
 * The /report page body (PRD 5.7): Today | This Week toggle, score ring,
 * went well / mistakes / fixes sections, Regenerate, and "Apply to tomorrow's
 * plan" (re-runs the existing day generator with the fixes as corrections).
 */

interface ReportContent {
  went_well: string[];
  mistakes: { issue: string; evidence: string }[];
  fixes: { food_suggestion: string; reason: string }[];
}

interface ReportPayload {
  report: ({
    report_date: string;
    scope: string;
    score: number | null;
    facts: unknown;
    content: ReportContent | null;
  } & { cached?: boolean }) | null;
  cached?: boolean;
}

interface GenerateResponse {
  data: (ReportPayload & { empty?: boolean; message?: string }) | null;
  error?: string | null;
}

const BUSY_MESSAGE = "The AI service is busy right now. Please try again in a moment.";

export function ReportView({ today }: { today: string }) {
  const router = useRouter();
  const [scope, setScope] = useState<"day" | "week">("day");
  const [report, setReport] = useState<ReportPayload["report"]>(null);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);

  /**
   * Fetch the report. All synchronous setState calls live in the event
   * handlers below; this only touches state after the first await so the
   * effect that fires it never causes cascading renders.
   */
  const load = useCallback(
    async (nextScope: "day" | "week", regenerate = false) => {
      try {
        const response = await fetch("/api/report/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope: nextScope, date: today, regenerate }),
        });
        const json = (await response.json().catch(() => null)) as GenerateResponse | null;
        if (json?.data && "empty" in json.data && json.data.empty) {
          setReport(null);
          setError(null);
          setEmptyMessage(json.data.message ?? "Log some meals first.");
        } else if (!response.ok || !json?.data || json.error) {
          throw new Error(json?.error ?? BUSY_MESSAGE);
        } else {
          setReport(json.data.report);
          setError(null);
          setEmptyMessage(null);
        }
      } catch (caught) {
        setReport(null);
        setError(caught instanceof Error && caught.message ? caught.message : BUSY_MESSAGE);
      } finally {
        setLoading(false);
        setRegenerating(false);
      }
    },
    [today]
  );

  useEffect(() => {
    void (async () => {
      await load(scope);
    })();
  }, [scope, load]);

  function changeScope(next: "day" | "week") {
    setScope(next);
    setLoading(true);
    setError(null);
    setEmptyMessage(null);
  }

  function retry() {
    setError(null);
    setEmptyMessage(null);
    setLoading(true);
    void load(scope);
  }

  function regenerate() {
    setRegenerating(true);
    setError(null);
    setEmptyMessage(null);
    void load(scope, true);
  }

  async function applyToTomorrow() {
    if (!report?.content) return;
    setApplying(true);
    setError(null);
    try {
      const response = await fetch("/api/plan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "day",
          date: addDays(today, 1),
          corrections: report.content.fixes.map((fix) => fix.food_suggestion),
        }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || json?.error) {
        throw new Error(json?.error ?? "We couldn't regenerate tomorrow's plan right now.");
      }
      setApplied(true);
      toast.success("Tomorrow's plan updated with your fixes.");
      router.refresh();
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message ? caught.message : BUSY_MESSAGE;
      setError(message);
      toast.error(message);
    } finally {
      setApplying(false);
    }
  }

  const content = report?.content;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2" role="tablist" aria-label="Report scope">
        <div className="flex gap-1 rounded-xl border-2 border-foreground/20 bg-muted p-1">
          <Button
            type="button"
            variant={scope === "day" ? "secondary" : "ghost"}
            size="sm"
            role="tab"
            aria-selected={scope === "day"}
            onClick={() => changeScope("day")}
          >
            Today
          </Button>
          <Button
            type="button"
            variant={scope === "week" ? "secondary" : "ghost"}
            size="sm"
            role="tab"
            aria-selected={scope === "week"}
            onClick={() => changeScope("week")}
          >
            This Week
          </Button>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading || regenerating || !content}
          onClick={regenerate}
        >
          <RefreshCwIcon className={regenerating ? "size-4 animate-spin" : "size-4"} aria-hidden />
          Regenerate
        </Button>
      </div>

      {loading ? (
        <LoadingSkeleton scope={scope} />
      ) : error ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-5">
            <p
              role="alert"
              className="w-full rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
            >
              {error}
            </p>
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : emptyMessage ? (
        <EmptyState
          emoji="🍽️"
          title="Not enough to report yet"
          description={emptyMessage}
          action={
            <Button asChild variant="outline" size="sm">
              <a href="/log">Snap or type a meal</a>
            </Button>
          }
        />
      ) : !content ? (
        <EmptyState
          emoji="📝"
          title="No report for this period"
          description="Tap Regenerate to build one from your logs."
          action={
            <Button variant="outline" size="sm" onClick={regenerate}>
              <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
              Regenerate
            </Button>
          }
        />
      ) : (
        <>
          {report?.cached ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Showing your saved report. Tap Regenerate for a fresh one.
            </p>
          ) : null}
          <Card>
            <CardHeader className="grid-cols-[auto_1fr] items-center gap-4">
              <ScoreRing score={report?.score ?? 0} />
              <div className="min-w-0">
                <CardTitle className="text-base">
                  {scope === "day" ? "Today's report" : "This week's report"}
                </CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Computed from your logs vs your targets. The score blends calorie
                  closeness, macros and how much of your plan you actually ate.
                </p>
              </div>
            </CardHeader>
          </Card>

          <Card className="border-teal/40">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <CheckCircle2Icon className="size-4 text-teal" aria-hidden="true" />
                What went well
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-teal">
                {content.went_well.map((point, index) => (
                  <li key={index}>{point}</li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card className="border-tomato/40">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <TriangleAlertIcon className="size-4 text-destructive" aria-hidden="true" />
                Mistakes
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {content.mistakes.map((mistake, index) => (
                  <li key={index} className="text-sm">
                    <p className="font-semibold">{mistake.issue}</p>
                    <Badge variant="warning" className="mt-1 font-normal">
                      <span className="tabular-nums">{mistake.evidence}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card className="border-mustard/60">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <LightbulbIcon className="size-4 text-mustard" aria-hidden="true" />
                What to do next
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {content.fixes.map((fix, index) => (
                  <li key={index} className="rounded-xl bg-secondary/15 px-3 py-2 text-sm">
                    <p className="font-semibold">{fix.food_suggestion}</p>
                    <p className="text-muted-foreground">{fix.reason}</p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Button
            className="w-full sm:w-auto sm:self-start"
            onClick={applyToTomorrow}
            disabled={applying || content.fixes.length === 0}
          >
            {applying ? (
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                />
                Regenerating tomorrow...
              </span>
            ) : applied ? (
              "Tomorrow's plan updated ✓"
            ) : (
              "Apply to tomorrow's plan"
            )}
          </Button>
          {applied ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Tomorrow ({addDays(today, 1)}) was regenerated with these fixes as extra instructions.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function LoadingSkeleton({ scope }: { scope: "day" | "week" }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading report">
      <Card>
        <CardContent className="flex items-center gap-4 pt-6">
          <Skeleton className="size-[132px] rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </CardContent>
      </Card>
      {[0, 1].map((index) => (
        <Card key={`${scope}-${index}`}>
          <CardContent className="space-y-2 pt-6">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
