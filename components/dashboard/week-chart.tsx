"use client";

import { useReducedMotion } from "framer-motion";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const FESTIVAL_BARS = ["#0F9D8A", "#F5A623", "#C2185B", "#E53935", "#1B1F3B"];

/** 7-day planned-calories bar chart with the daily target as a dashed line. */
export function WeekChart({
  data,
  target,
}: {
  data: { label: string; calories: number; isToday?: boolean }[];
  target: number;
}) {
  const reduce = useReducedMotion();

  return (
    <div className="h-56 w-full" aria-label="Planned calories for the next 7 days">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="#E4CFA6" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12, fill: "#5C6079", fontWeight: 600 }}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "#5C6079" }}
            width={44}
          />
          <Tooltip
            formatter={(value) => [`${value} kcal`, "Planned"]}
            cursor={{ fill: "rgba(245,166,35,0.12)" }}
            contentStyle={{
              borderRadius: 12,
              border: "2px solid #1B1F3B",
              background: "#FFFDF7",
              boxShadow: "3px 3px 0 0 #1B1F3B",
              fontSize: 12,
              fontWeight: 600,
            }}
          />
          <ReferenceLine
            y={target}
            strokeDasharray="5 5"
            stroke="#C2185B"
            strokeWidth={2}
            ifOverflow="extendDomain"
          />
          <Bar
            dataKey="calories"
            radius={[8, 8, 4, 4]}
            maxBarSize={34}
            isAnimationActive={!reduce}
          >
            {data.map((entry, index) => (
              <Cell
                key={entry.label}
                fill={
                  entry.isToday
                    ? "#C2185B"
                    : FESTIVAL_BARS[index % FESTIVAL_BARS.length]
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
