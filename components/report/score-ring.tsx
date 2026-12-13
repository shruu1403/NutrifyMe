"use client";

import { motion, useReducedMotion } from "framer-motion";

/** Animated ring for the report score (0-100), matching the calorie ring. */
export function ScoreRing({ score, size = 132 }: { score: number; size?: number }) {
  const reduce = useReducedMotion();
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(score, 100));
  const fraction = clamped / 100;
  const offset = circumference * (1 - fraction);
  const colour = clamped >= 70 ? "#0F9D8A" : clamped >= 40 ? "#F5A623" : "#C62828";

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Report score ${clamped} out of 100`}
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
          transition={{ duration: reduce ? 0 : 0.9, ease: "easeOut" }}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ stroke: colour }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-heading text-3xl font-extrabold tabular-nums">{clamped}</span>
        <span className="text-[11px] font-semibold text-muted-foreground">out of 100</span>
      </div>
    </div>
  );
}
