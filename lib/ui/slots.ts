import type { MealSlot } from "@/lib/ai/schemas";

/** Presentation-only metadata for meal slots (emoji + soft festival colours). */
export const SLOT_META: Record<
  MealSlot,
  { emoji: string; chip: string; bar: string }
> = {
  breakfast: {
    emoji: "🥣",
    chip: "border-mustard/60 bg-mustard/30 text-navy",
    bar: "bg-mustard",
  },
  snack_am: {
    emoji: "🍎",
    chip: "border-teal/40 bg-teal/15 text-navy",
    bar: "bg-teal",
  },
  lunch: {
    emoji: "🍛",
    chip: "border-tomato/35 bg-tomato/15 text-navy",
    bar: "bg-tomato",
  },
  snack_pm: {
    emoji: "🫖",
    chip: "border-magenta/30 bg-magenta/10 text-navy",
    bar: "bg-magenta",
  },
  dinner: {
    emoji: "🍲",
    chip: "border-navy/30 bg-navy/10 text-navy",
    bar: "bg-navy",
  },
};

export function slotMeta(slot: string) {
  return SLOT_META[slot as MealSlot] ?? SLOT_META.breakfast;
}
