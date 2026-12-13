import * as React from "react";
import { cn } from "cn";

/**
 * Friendly illustrated empty state: an emoji/illustration, a short line and a
 * clear action. Used by every screen that can have no data.
 */
export function EmptyState({
  emoji = "🍽️",
  title,
  description,
  action,
  className,
}: {
  emoji?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "festive-panel flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-foreground/25 bg-card/70 px-5 py-9 text-center",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-16 place-items-center rounded-full border-2 border-foreground/20 bg-secondary/40 text-3xl"
      >
        {emoji}
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <p className="font-heading text-lg font-bold text-foreground">{title}</p>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
