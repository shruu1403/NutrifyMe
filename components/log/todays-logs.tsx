"use client";

import { useEffect, useState } from "react";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SLOT_LABELS, type MealSlot } from "@/lib/ai/schemas";
import { toISODate } from "@/lib/dates";
import { slotMeta } from "@/lib/ui/slots";

/**
 * "Today's logs" under the Snap | Type tabs (Day 3): fetched from
 * GET /api/log?date=today, with a delete action per log. "Today" is computed
 * in the browser (the user's local calendar date), never during prerendering.
 */

interface TodayLogItem {
  name: string;
  quantity: number;
  unit: string;
}

interface TodayLog {
  id: string;
  date: string;
  slot: string;
  source: string;
  items: TodayLogItem[] | null;
  totals: { calories: number };
}

const SOURCE_LABEL: Record<string, string> = {
  photo: "Snap",
  text: "Typed",
  manual: "Manual",
};

export function TodaysLogs({ refreshKey }: { refreshKey: number }) {
  const [logs, setLogs] = useState<TodayLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Fetch today's logs — "today" is the browser's local date (never prerendered).
  useEffect(() => {
    let cancelled = false;
    const today = toISODate(new Date());
    fetch(`/api/log?date=${today}`)
      .then(async (response) => {
        const json = (await response.json().catch(() => null)) as
          | { data?: { logs?: TodayLog[] }; error?: string | null }
          | null;
        if (!response.ok || !json || json.error) {
          throw new Error(json?.error ?? "We couldn't load today's logs.");
        }
        return json.data?.logs ?? [];
      })
      .then((loaded) => {
        if (!cancelled) {
          setLogs(loaded);
          setError(null);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(
            caught instanceof Error ? caught.message : "We couldn't load today's logs."
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, reloadKey]);

  async function deleteLog(id: string) {
    setDeletingId(id);
    setError(null);
    try {
      const response = await fetch(`/api/log/${id}`, { method: "DELETE" });
      const json = (await response.json().catch(() => null)) as
        | { error?: string | null }
        | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "We couldn't delete that log.");
      }
      setLogs((current) => (current ?? []).filter((log) => log.id !== id));
      toast.success("Log deleted.");
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "We couldn't delete that log.";
      setError(message);
      toast.error(message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Today's logs">
      <h2 className="font-heading text-sm font-bold tracking-wide text-muted-foreground uppercase">
        Today&apos;s logs
      </h2>

      {error && (
        <div className="flex flex-col gap-2">
          <p
            role="alert"
            className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
          >
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Try again
          </Button>
        </div>
      )}

      {logs === null && !error && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}

      {logs !== null && logs.length === 0 && !error && (
        <EmptyState
          emoji="🥘"
          title="Nothing logged yet today"
          description="Snap your plate or type what you ate above — it only takes a moment."
        />
      )}

      {logs !== null && logs.length > 0 && (
        <ul className="flex flex-col gap-2">
          {logs.map((log) => (
            <li key={log.id}>
              <Card>
                <CardContent className="flex items-start justify-between gap-3 py-3">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      className="grid size-9 shrink-0 place-items-center rounded-lg border-2 border-foreground/15 bg-secondary/25 text-lg"
                      aria-hidden="true"
                    >
                      {slotMeta(log.slot).emoji}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold">
                          {SLOT_LABELS[log.slot as MealSlot] ?? log.slot}
                        </span>
                        <Badge variant="outline" className="h-5 px-2 text-[11px]">
                          {SOURCE_LABEL[log.source] ?? log.source}
                        </Badge>
                      </div>
                      <p className="truncate text-sm text-muted-foreground">
                        {(log.items ?? [])
                          .map((item) => `${item.quantity} ${item.unit} ${item.name}`)
                          .join(", ")}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-lg bg-muted px-2 py-1 text-sm font-bold tabular-nums">
                      {log.totals.calories} kcal
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => void deleteLog(log.id)}
                          disabled={deletingId === log.id}
                          aria-label={`Delete ${SLOT_LABELS[log.slot as MealSlot] ?? log.slot} log`}
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Delete this log</TooltipContent>
                    </Tooltip>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
