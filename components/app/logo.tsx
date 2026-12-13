import { cn } from "cn";

/**
 * NutrifyMe wordmark + a small hand-drawn plate/leaf SVG. `tone="light"` is
 * for the navy sidebar; the default is for cream backgrounds.
 */
export function Logo({
  className,
  tone = "dark",
  showWordmark = true,
}: {
  className?: string;
  tone?: "dark" | "light";
  showWordmark?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <svg
        viewBox="0 0 40 40"
        className="size-9 shrink-0 drop-shadow-[1px_1px_0_rgba(27,31,59,0.25)]"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="20" cy="20" r="18" fill="#F5A623" stroke="#1B1F3B" strokeWidth="2.5" />
        <circle cx="20" cy="20" r="11.5" fill="#FFF3DC" stroke="#1B1F3B" strokeWidth="2" />
        <path
          d="M20 26c-4.2-1.1-6.5-4.1-6.5-8 4.1.1 6.6 2.4 6.5 8Z"
          fill="#0F9D8A"
          stroke="#1B1F3B"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M20.6 26c.2-4.6 2.4-7.2 6.2-8 .3 3.7-1.8 7-6.2 8Z"
          fill="#C2185B"
          stroke="#1B1F3B"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M20 26.5c0-2.6.1-5.2.4-7.7"
          fill="none"
          stroke="#1B1F3B"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      {showWordmark && (
        <span
          className={cn(
            "font-heading text-xl leading-none font-extrabold tracking-tight",
            tone === "light" ? "text-cream" : "text-navy"
          )}
        >
          Nutrify
          <span className={tone === "light" ? "text-mustard" : "text-magenta"}>
            Me
          </span>
        </span>
      )}
    </span>
  );
}
