"use client";

import { useMemo } from "react";
import { motion, useReducedMotion } from "framer-motion";

const COLOURS = ["#C2185B", "#F5A623", "#0F9D8A", "#E53935", "#1B1F3B"];

/**
 * Lightweight CSS/SVG-free confetti: 18 tiny coloured diamonds for ~1.5s.
 * No canvas, no images; skipped entirely when reduced motion is requested.
 */
export function ConfettiBurst({ show = true }: { show?: boolean }) {
  const reduce = useReducedMotion();

  const pieces = useMemo(
    () =>
      Array.from({ length: 18 }, (_, index) => ({
        left: 6 + ((index * 37) % 88),
        drift: ((index % 5) - 2) * 34,
        rotate: 180 + index * 33,
        delay: (index % 6) * 0.04,
        size: index % 3 === 0 ? 8 : 6,
      })),
    []
  );

  if (!show || reduce) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[70] overflow-hidden"
    >
      {pieces.map((piece, index) => (
        <motion.span
          key={index}
          className="absolute top-0 block rounded-[2px]"
          style={{
            left: `${piece.left}%`,
            width: piece.size,
            height: piece.size,
            backgroundColor: COLOURS[index % COLOURS.length],
            rotate: 45,
          }}
          initial={{ y: -20, opacity: 1 }}
          animate={{
            y: "72vh",
            x: piece.drift,
            rotate: piece.rotate,
            opacity: 0,
          }}
          transition={{
            duration: 1.4,
            delay: piece.delay,
            ease: "easeOut",
          }}
        />
      ))}
    </div>
  );
}
