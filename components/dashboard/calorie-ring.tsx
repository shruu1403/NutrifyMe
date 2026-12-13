"use client";

import { motion, useReducedMotion } from "framer-motion";

/** Colour shifts as the day fills: teal → mustard → magenta near the target. */
function ringColour(fraction: number): string {
  if (fraction >= 0.9) return "#C2185B";
  if (fraction >= 0.7) return "#F5A623";
  return "#0F9D8A";
}

/**
 * Animated SVG progress ring for consumed vs target calories. Starts at zero
 * on mount, then draws to the actual fraction; colour changes near the target.
 */
export function CalorieRing({
  consumed,
  target,
  size = 148,
}: {
  consumed: number;
  target: number;
  size?: number;
}) {
  const reduce = useReducedMotion();
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  // Calorie targets use Display type elsewhere: the client needs no date here.
  const fraction = target > 0 ? Math.min(consumed / target, 1) : 0;
  const colour = ringColour(fraction);
  const offset = circumference * (1 - fraction);

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${consumed} of ${target} kcal consumed today`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-muted"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={reduce ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: reduce ? 0 : 0.95, ease: "easeOut" }}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ stroke: colour }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-heading text-3xl font-extrabold tabular-nums text-foreground">
          {consumed}
        </span>
        <span className="text-[11px] font-semibold text-muted-foreground">
          of {target} kcal
        </span>
      </div>
    </div>
  );
}
