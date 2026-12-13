import { cn } from "cn";

/** Loading placeholder block (shadcn-style, used by the page skeletons). */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "animate-pulse rounded-xl border-2 border-border/60 bg-muted",
        className
      )}
      {...props}
    />
  );
}

export { Skeleton };
