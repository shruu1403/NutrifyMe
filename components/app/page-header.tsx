import { cn } from "cn";

/**
 * Consistent page heading: emoji tile, title, one-line description and
 * optional actions. Used by every app screen so they share a festival look.
 */
export function PageHeader({
  emoji,
  title,
  description,
  actions,
  className,
}: {
  emoji?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "festive-panel flex flex-col gap-3 rounded-2xl border-2 border-foreground bg-card/85 p-4 shadow-[3px_3px_0_0_var(--foreground)] sm:flex-row sm:items-center sm:justify-between sm:p-5",
        className
      )}
    >
      <div className="flex items-start gap-3">
        {emoji && (
          <span
            className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-foreground/20 bg-secondary/30 text-2xl"
            aria-hidden="true"
          >
            {emoji}
          </span>
        )}
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl leading-tight font-extrabold text-foreground">
            {title}
          </h1>
          {description && (
            <p className="max-w-prose text-sm font-medium text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
