"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  CalendarArrowDownIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  CheckIcon,
  CircleSlashIcon,
  GripVerticalIcon,
  MinusIcon,
  PlusIcon,
  RefreshCwIcon,
  ShuffleIcon,
  Trash2Icon,
} from "lucide-react";
import { FoodSearch, type FoodSearchItem } from "@/components/FoodSearch";
import { AddMealDialog, type AddMealPayload } from "@/components/plan/add-meal-dialog";
import { SwapSheet } from "@/components/plan/swap-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { MEAL_SLOTS, SLOT_LABELS, type MealSlot } from "@/lib/ai/schemas";
import { formatMealTime } from "@/lib/dates";
import { createPersonalFood, personalFoodLabel } from "@/lib/personal-foods";
import { round1 } from "@/lib/nutrition/totals";
import { slotMeta } from "@/lib/ui/slots";
import { toast } from "sonner";
import { cn } from "cn";

/**
 * /plan with manual editing (PRD 5.5, Day 4): week/day views, per-meal editing
 * (time, item quantities, add/remove items, AI swap, remove with confirmation,
 * add meal), drag and drop with a "Move or copy" fallback. Drag rules: within
 * a day meals MOVE between slots (all slot headers always render, so targets
 * never disappear); across days a meal is COPIED into the same slot only
 * (dinner → dinner). Touch dragging works via a long-press handle. Edits are
 * optimistic with rollback on API error; day totals and the "Off target"
 * badge recompute live in the browser from the item rows.
 */

export interface PlanItemView {
  food_id: string;
  name: string;
  quantity: number;
  unit: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface PlanMealView {
  id: string;
  planDate: string;
  slot: MealSlot;
  slotLabel: string;
  mealTime: string | null;
  mealTimeRaw: string | null;
  position: number;
  note: string | null;
  status: string;
  items: PlanItemView[];
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface PlanDayView {
  date: string;
  label: string;
  fullLabel: string;
  isToday: boolean;
  meals: PlanMealView[];
}

export interface PlanTargets {
  calories: number;
  proteinG: number;
}

const STATUS_BADGE: Record<string, { label: string; variant: "secondary" | "success" | "outline" }> = {
  planned: { label: "Planned", variant: "secondary" },
  eaten: { label: "Eaten", variant: "success" },
  skipped: { label: "Skipped", variant: "outline" },
};

// ---- pure helpers ---------------------------------------------------------

/** Rescale an item's nutrients to a new quantity (per-item nutrients × ratio). */
function scaleItem(item: PlanItemView, newQuantity: number): PlanItemView {
  const clamped = Math.min(20, Math.max(0.5, newQuantity));
  if (item.quantity <= 0 || clamped === item.quantity) return { ...item, quantity: clamped };
  const factor = clamped / item.quantity;
  return {
    ...item,
    quantity: clamped,
    calories: Math.round(item.calories * factor),
    protein_g: round1(item.protein_g * factor),
    carbs_g: round1(item.carbs_g * factor),
    fat_g: round1(item.fat_g * factor),
    fibre_g: round1(item.fibre_g * factor),
  };
}

function itemsToMealTotals(
  items: PlanItemView[]
): Pick<PlanMealView, "calories" | "proteinG" | "carbsG" | "fatG"> {
  return {
    calories: Math.round(items.reduce((sum, item) => sum + item.calories, 0)),
    proteinG: round1(items.reduce((sum, item) => sum + item.protein_g, 0)),
    carbsG: round1(items.reduce((sum, item) => sum + item.carbs_g, 0)),
    fatG: round1(items.reduce((sum, item) => sum + item.fat_g, 0)),
  };
}

function isOffTarget(calories: number, target: number): boolean {
  return target > 0 && Math.abs(calories - target) / target > 0.1;
}

/** A plan_meals row as POST /api/plan/meal (and the eat route) return it. */
interface MealRowPayload {
  id: string;
  plan_date: string;
  slot: string;
  meal_time: string | null;
  position: number | null;
  note: string | null;
  status: string;
  items: PlanItemView[];
}

function mealFromRow(row: MealRowPayload): PlanMealView {
  const slot = row.slot as MealSlot;
  return {
    id: row.id,
    planDate: row.plan_date,
    slot,
    slotLabel: SLOT_LABELS[slot] ?? slot,
    mealTime: formatMealTime(row.meal_time),
    mealTimeRaw: row.meal_time ? row.meal_time.slice(0, 5) : null,
    position: row.position ?? 0,
    note: row.note,
    status: row.status,
    items: row.items,
    ...itemsToMealTotals(row.items),
  };
}

/** POST /api/plan/meal — creates a meal (Add meal dialog and cross-day copy). */
async function postMeal(payload: AddMealPayload): Promise<MealRowPayload> {
  const response = await fetch("/api/plan/meal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await response.json().catch(() => null)) as
    | { data?: MealRowPayload; error?: string | null }
    | null;
  if (!response.ok || !json || json.error || !json.data) {
    throw new Error(json?.error ?? "We couldn't add that meal. Please try again.");
  }
  return json.data;
}

/** Slot order within a day (fixed), used to sort meals and lay out groups. */
function bySlotThenTime(a: PlanMealView, b: PlanMealView): number {
  return (
    MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot) ||
    (a.mealTimeRaw ?? "99:99").localeCompare(b.mealTimeRaw ?? "99:99") ||
    a.position - b.position
  );
}

/**
 * Every slot the day must render a header for: the user's meals-per-day slots
 * plus any slot that still holds meals. Headers never disappear while
 * dragging, so there is always a labelled drop target to swap into.
 */
function slotsForDay(day: PlanDayView, userSlots: MealSlot[]): MealSlot[] {
  const slots = [...userSlots];
  for (const slot of MEAL_SLOTS) {
    if (!slots.includes(slot) && day.meals.some((meal) => meal.slot === slot)) {
      slots.push(slot);
    }
  }
  return slots;
}

// ---- DnD wrappers ---------------------------------------------------------

/**
 * Mouse-only pointer sensor: touch pointers are left to TouchSensor below, so
 * a finger on the drag handle can scroll the page until the drag is actually
 * intended (long-press) instead of hijacking every tap.
 */
class MouseSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: event }: React.PointerEvent) => event.pointerType === "mouse",
    },
  ];
}

function DragHandle({ mealId, disabled }: { mealId: string; disabled?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `m:${mealId}`,
    disabled,
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      aria-label="Drag to move this meal to another slot, or copy it to another day (press and hold on touch)"
      className={cn(
        "grid size-9 touch-none cursor-grab place-items-center rounded-lg border-2 border-transparent text-muted-foreground select-none [-webkit-touch-callout:none] hover:border-foreground/20 hover:bg-muted hover:text-foreground active:cursor-grabbing",
        isDragging && "opacity-50"
      )}
    >
      <GripVerticalIcon className="size-4" aria-hidden="true" />
    </button>
  );
}

function SlotDropZone({ id, children }: { id: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "rounded-xl border-2 border-transparent p-1.5 transition-colors",
        isOver && "border-primary/50 bg-primary/5"
      )}
    >
      {children}
    </div>
  );
}

// ---- main component -------------------------------------------------------

export function PlanView({
  days: initialDays,
  targets,
  slots: userSlots,
}: {
  days: PlanDayView[];
  targets: PlanTargets;
  /** Slots the user plans meals for (from meals_per_day) — always rendered. */
  slots: MealSlot[];
}) {
  const router = useRouter();
  const [days, setDays] = useState<PlanDayView[]>(initialDays);
  // Resync when the server sends fresh props (e.g. after "Regenerate day"
  // triggers router.refresh()) while keeping optimistic edits between renders.
  // setState during render is React's sanctioned pattern for this — it never
  // runs inside an effect.
  const [lastProps, setLastProps] = useState(initialDays);
  if (lastProps !== initialDays) {
    setLastProps(initialDays);
    setDays(initialDays);
  }
  const [mode, setMode] = useState<"week" | "day">("week");
  const [selectedDate, setSelectedDate] = useState(initialDays[0]?.date ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busyMealId, setBusyMealId] = useState<string | null>(null);
  const [regeneratingDate, setRegeneratingDate] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<PlanMealView | null>(null);

  const [editingTimeId, setEditingTimeId] = useState<string | null>(null);
  const [addingFoodMealId, setAddingFoodMealId] = useState<string | null>(null);
  const [pendingFood, setPendingFood] = useState<{
    mealId: string;
    food: FoodSearchItem;
    quantity: number;
  } | null>(null);
  const [swapMeal, setSwapMeal] = useState<PlanMealView | null>(null);
  const [addMealDay, setAddMealDay] = useState<PlanDayView | null>(null);
  const [deleteMeal, setDeleteMeal] = useState<PlanMealView | null>(null);
  const [moveMeal, setMoveMeal] = useState<PlanMealView | null>(null);
  const [moveTargetDate, setMoveTargetDate] = useState("");
  const [moveTargetSlot, setMoveTargetSlot] = useState<MealSlot>("lunch");

  // Mouse drags start after 6px; touch drags after a short press-and-hold so
  // page scrolling keeps working on phones (DragOverlay keeps the meal visible
  // under the finger).
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  );

  // ---- local state helpers ----

  function findMeal(mealId: string): PlanMealView | null {
    for (const day of days) {
      const meal = day.meals.find((m) => m.id === mealId);
      if (meal) return meal;
    }
    return null;
  }

  function replaceMeal(mealId: string, next: PlanMealView | null) {
    setDays((prev) =>
      prev.map((day) => ({
        ...day,
        meals: next
          ? day.meals.map((m) => (m.id === mealId ? next : m))
          : day.meals.filter((m) => m.id !== mealId),
      }))
    );
  }

  /** Add a freshly created row (Add meal / cross-day copy) to its day. */
  function appendMeal(row: MealRowPayload) {
    const meal = mealFromRow(row);
    setDays((prev) =>
      prev.map((day) =>
        day.date === meal.planDate ? { ...day, meals: [...day.meals, meal] } : day
      )
    );
  }

  /** End-of-group position for a (date, slot) in the current local state. */
  function appendPosition(date: string, slot: MealSlot): number {
    const day = days.find((d) => d.date === date);
    return (
      (day?.meals ?? [])
        .filter((m) => m.slot === slot)
        .reduce((max, m) => Math.max(max, m.position), -1) + 1
    );
  }

  // ---- API actions (optimistic, rollback on error) ----

  async function patchMeal(
    mealId: string,
    body: Record<string, unknown>,
    optimistic?: (meal: PlanMealView) => PlanMealView
  ): Promise<boolean> {
    const snapshot = days;
    const meal = findMeal(mealId);
    setError(null);
    setBusyMealId(mealId);
    if (optimistic && meal) replaceMeal(mealId, optimistic(meal));
    try {
      const response = await fetch(`/api/plan/meal/${mealId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: { items?: PlanItemView[] }; error?: string | null }
        | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "We couldn't save that change. Please try again.");
      }
      // Server-authoritative items (recomputed nutrients) replace the guess.
      const current = findMeal(mealId);
      if (json.data?.items && current) {
        const items = json.data.items;
        replaceMeal(mealId, { ...current, items, ...itemsToMealTotals(items) });
      }
      return true;
    } catch (caught) {
      setDays(snapshot);
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusyMealId(null);
    }
  }

  async function changeItemQuantity(meal: PlanMealView, index: number, newQuantity: number) {
    if (newQuantity < 0.5 || newQuantity > 20) return;
    const nextItems = meal.items.map((item, i) => (i === index ? scaleItem(item, newQuantity) : item));
    await patchMeal(
      meal.id,
      { items: nextItems.map(({ food_id, quantity }) => ({ food_id, quantity })) },
      (m) => ({ ...m, items: nextItems, ...itemsToMealTotals(nextItems) })
    );
  }

  async function removeItem(meal: PlanMealView, index: number) {
    if (meal.items.length <= 1) return;
    const nextItems = meal.items.filter((_, i) => i !== index);
    await patchMeal(
      meal.id,
      { items: nextItems.map(({ food_id, quantity }) => ({ food_id, quantity })) },
      (m) => ({ ...m, items: nextItems, ...itemsToMealTotals(nextItems) })
    );
  }

  async function addFoodToMeal(meal: PlanMealView) {
    const pending = pendingFood;
    if (!pending || pending.mealId !== meal.id) return;
    const newItem: PlanItemView = {
      food_id: pending.food.id,
      name: pending.food.name,
      quantity: pending.quantity,
      unit: pending.food.serving_unit,
      calories: Math.round(pending.food.calories * pending.quantity),
      protein_g: round1(pending.food.protein_g * pending.quantity),
      carbs_g: round1(pending.food.carbs_g * pending.quantity),
      fat_g: round1(pending.food.fat_g * pending.quantity),
      fibre_g: round1(pending.food.fibre_g * pending.quantity),
    };
    const nextItems = [...meal.items, newItem];
    setPendingFood(null);
    setAddingFoodMealId(null);
    await patchMeal(
      meal.id,
      { items: nextItems.map(({ food_id, quantity }) => ({ food_id, quantity })) },
      (m) => ({ ...m, items: nextItems, ...itemsToMealTotals(nextItems) })
    );
  }

  async function saveTime(meal: PlanMealView, value: string) {
    setEditingTimeId(null);
    const ok = await patchMeal(
      meal.id,
      { meal_time: value || null },
      (m) => ({ ...m, mealTimeRaw: value || null, mealTime: value ? formatMealTime(value) : null })
    );
    if (ok) toast.success("Meal time updated.");
  }

  async function applyMove(
    meal: PlanMealView,
    targetDate: string,
    targetSlot: MealSlot
  ): Promise<boolean> {
    const snapshot = days;
    const position = appendPosition(targetDate, targetSlot);
    setError(null);
    setBusyMealId(meal.id);
    // Optimistic: out of the old day, into the new day's slot group.
    setDays((prev) =>
      prev
        .map((day) => ({ ...day, meals: day.meals.filter((m) => m.id !== meal.id) }))
        .map((day) =>
          day.date === targetDate
            ? {
                ...day,
                meals: [
                  ...day.meals,
                  {
                    ...meal,
                    planDate: targetDate,
                    slot: targetSlot,
                    slotLabel: SLOT_LABELS[targetSlot],
                    position,
                  },
                ],
              }
            : day
        )
    );
    try {
      const response = await fetch(`/api/plan/meal/${meal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_date: targetDate, slot: targetSlot, position }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "We couldn't move that meal. Please try again.");
      }
      return true;
    } catch (caught) {
      setDays(snapshot);
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusyMealId(null);
    }
  }

  /** Mark today's planned meal skipped (the "track what I eat" other branch). */
  async function skipMeal(meal: PlanMealView) {
    const ok = await patchMeal(meal.id, { status: "skipped" }, (m) => ({
      ...m,
      status: "skipped",
    }));
    if (ok) toast.success("Meal skipped for today.");
  }

  /**
   * "I ate this": log the planned meal into the day's food log and mark it
   * eaten, so following the plan counts exactly like a snapped/typed meal.
   */
  async function markEaten(meal: PlanMealView) {
    const snapshot = days;
    setError(null);
    setBusyMealId(meal.id);
    replaceMeal(meal.id, { ...meal, status: "eaten" });
    try {
      const response = await fetch(`/api/plan/meal/${meal.id}/eat`, { method: "POST" });
      const json = (await response.json().catch(() => null)) as
        | { data?: MealRowPayload; error?: string | null }
        | null;
      if (!response.ok || !json || json.error || !json.data) {
        throw new Error(json?.error ?? "We couldn't log that meal. Please try again.");
      }
      const next = mealFromRow(json.data);
      replaceMeal(meal.id, next);
      toast.success("Meal logged — your rings are updated.");
    } catch (caught) {
      setDays(snapshot);
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setBusyMealId(null);
    }
  }

  async function confirmDeleteMeal() {
    const meal = deleteMeal;
    if (!meal) return;
    setDeleteMeal(null);
    const snapshot = days;
    setError(null);
    setBusyMealId(meal.id);
    try {
      const response = await fetch(`/api/plan/meal/${meal.id}`, { method: "DELETE" });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "We couldn't remove that meal. Please try again.");
      }
      replaceMeal(meal.id, null);
      toast.success("Meal removed from your plan.");
    } catch (caught) {
      setDays(snapshot);
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setBusyMealId(null);
    }
  }

  async function addMeal(payload: AddMealPayload): Promise<boolean> {
    setError(null);
    try {
      const row = await postMeal(payload);
      appendMeal(row);
      toast.success("Meal added to your plan.");
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      return false;
    }
  }

  /**
   * Copy a meal to another day, same slot (cross-day drags copy rather than
   * cut): POST the original's ids + quantities; the server recomputes nutrients
   * and attaches the copy to the plan covering that date.
   */
  async function copyMealToDay(meal: PlanMealView, targetDate: string) {
    setError(null);
    setBusyMealId(meal.id);
    try {
      const row = await postMeal({
        plan_date: targetDate,
        slot: meal.slot,
        ...(meal.mealTimeRaw ? { meal_time: meal.mealTimeRaw } : {}),
        ...(meal.note ? { note: meal.note } : {}),
        items: meal.items.map(({ food_id, quantity }) => ({ food_id, quantity })),
      });
      appendMeal(row);
      toast.success("Meal copied to that day.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setBusyMealId(null);
    }
  }

  async function applySwap(
    items: { food_id: string; quantity: number }[],
    note: string
  ): Promise<boolean> {
    const meal = swapMeal;
    if (!meal) return false;
    const ok = await patchMeal(meal.id, { items, note });
    if (ok) {
      setSwapMeal(null);
      toast.success("Meal swapped.");
    }
    return ok;
  }

  async function regenerateDay(date: string) {
    setError(null);
    setRegeneratingDate(date);
    try {
      const response = await fetch("/api/plan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "day", date }),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: unknown; error?: string | null }
        | null;
      if (!response.ok || !json || json.error) {
        if (response.status === 502 || response.status === 503) {
          throw new Error("AI is busy — please try again in a minute.");
        }
        throw new Error(json?.error ?? "We couldn't regenerate that day. Please try again.");
      }
      toast.success("Day regenerated — fresh ideas on the plate.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setRegeneratingDate(null);
    }
  }

  function onDragStart(event: DragStartEvent) {
    const activeId = String(event.active.id);
    setActiveDrag(activeId.startsWith("m:") ? findMeal(activeId.slice(2)) : null);
  }

  function onDragEnd(event: DragEndEvent) {
    const activeId = String(event.active.id);
    if (!activeId.startsWith("m:")) return;
    const meal = findMeal(activeId.slice(2));
    if (!meal) return;
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId?.startsWith("d:")) return;
    // "d:{date}:{slot}" — every slot group renders a zone, so the target
    // always names both the day and the slot.
    const [targetDate, targetSlotPart] = overId.slice(2).split(":") as [string, MealSlot | undefined];
    const targetSlot = targetSlotPart ?? meal.slot;
    if (meal.planDate === targetDate) {
      // Within a day meals MOVE between slots (swap lunch/dinner by dragging
      // each onto the other's slot — the headers stay put as drop targets).
      if (meal.slot !== targetSlot) void applyMove(meal, targetDate, targetSlot);
      return;
    }
    // Across days the drag COPIES the meal, and only within the same category
    // (dinner → dinner); other slots are refused with an explanation.
    if (targetSlot !== meal.slot) {
      setError(
        `Copies keep the same slot — drag this ${meal.slotLabel.toLowerCase()} onto another day's ${meal.slotLabel.toLowerCase()}, or use "Move or copy".`
      );
      return;
    }
    void copyMealToDay(meal, targetDate);
  }

  const toggle = (
    <div
      className="grid w-fit grid-cols-2 gap-1 rounded-xl border-2 border-foreground/20 bg-muted p-1 text-sm"
      role="tablist"
      aria-label="Plan view"
    >
      {(["week", "day"] as const).map((option) => {
        const Icon = option === "week" ? CalendarRangeIcon : CalendarDaysIcon;
        return (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={mode === option}
            onClick={() => setMode(option)}
            className={cn(
              "flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 font-semibold capitalize transition-colors",
              mode === option
                ? "border-2 border-foreground bg-card text-foreground shadow-[2px_2px_0_0_var(--foreground)]"
                : "border-2 border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {option}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-foreground/15 bg-card/70 p-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="rounded-full border-2 border-foreground/15 bg-secondary/35 px-2.5 py-1 tabular-nums">
            🎯 {targets.calories} kcal
          </span>
          <span className="rounded-full border-2 border-foreground/15 bg-teal/15 px-2.5 py-1 tabular-nums">
            💪 {targets.proteinG} g protein
          </span>
          <span className="font-medium text-muted-foreground">
            Tap a time to edit · drag the handle to move or copy
          </span>
        </div>
        {toggle}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
        >
          {error}
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={(event) => {
          setActiveDrag(null);
          onDragEnd(event);
        }}
        onDragCancel={() => setActiveDrag(null)}
      >
        {mode === "week" ? (
          <div className="flex flex-col gap-3">
            {days.map((day) => (
              <DaySection
                key={day.date}
                day={day}
                targets={targets}
                slots={userSlots}
                busyMealId={busyMealId}
                regenerating={regeneratingDate === day.date}
                editingTimeId={editingTimeId}
                setEditingTimeId={setEditingTimeId}
                onSaveTime={saveTime}
                onChangeItemQuantity={changeItemQuantity}
                onRemoveItem={removeItem}
                addingFoodMealId={addingFoodMealId}
                setAddingFoodMealId={setAddingFoodMealId}
                pendingFood={pendingFood}
                setPendingFood={setPendingFood}
                onAddFood={addFoodToMeal}
                onSwap={setSwapMeal}
                onSkip={skipMeal}
                onEat={markEaten}
                onOpenMove={(meal) => {
                  setMoveMeal(meal);
                  setMoveTargetDate(day.date);
                  setMoveTargetSlot(meal.slot);
                }}
                onDelete={setDeleteMeal}
                onRegenerate={regenerateDay}
                onAddMeal={setAddMealDay}
              />
            ))}
          </div>
        ) : (
          <Tabs value={selectedDate} onValueChange={setSelectedDate}>
            <TabsList className="w-full justify-start overflow-x-auto">
              {days.map((day) => (
                <TabsTrigger
                  key={day.date}
                  value={day.date}
                  className="shrink-0 data-horizontal:flex-1 md:data-horizontal:flex-none"
                >
                  {day.label}
                  {day.isToday ? " · today" : ""}
                </TabsTrigger>
              ))}
            </TabsList>
            {days.map((day) => (
              <TabsContent key={day.date} value={day.date} className="mt-3">
                <DaySection
                  day={day}
                  targets={targets}
                  slots={userSlots}
                  busyMealId={busyMealId}
                  regenerating={regeneratingDate === day.date}
                  editingTimeId={editingTimeId}
                  setEditingTimeId={setEditingTimeId}
                  onSaveTime={saveTime}
                  onChangeItemQuantity={changeItemQuantity}
                  onRemoveItem={removeItem}
                  addingFoodMealId={addingFoodMealId}
                  setAddingFoodMealId={setAddingFoodMealId}
                  pendingFood={pendingFood}
                  setPendingFood={setPendingFood}
                  onAddFood={addFoodToMeal}
                  onSwap={setSwapMeal}
                  onSkip={skipMeal}
                  onEat={markEaten}
                  onOpenMove={(meal) => {
                    setMoveMeal(meal);
                    setMoveTargetDate(day.date);
                    setMoveTargetSlot(meal.slot);
                  }}
                  onDelete={setDeleteMeal}
                  onRegenerate={regenerateDay}
                  onAddMeal={setAddMealDay}
                />
              </TabsContent>
            ))}
          </Tabs>
        )}
        <DragOverlay dropAnimation={{ duration: 150, easing: "ease" }}>
          {activeDrag && (
            <div className="flex items-center gap-2 rounded-xl border-2 border-foreground bg-card px-3 py-2 text-sm font-semibold shadow-[4px_4px_0_0_var(--foreground)]">
              <span aria-hidden="true">{slotMeta(activeDrag.slot).emoji}</span>
              {activeDrag.slotLabel} ·{" "}
              <span className="font-normal text-muted-foreground">
                {activeDrag.items.map((item) => item.name).join(", ")}
              </span>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {swapMeal && (
        <SwapSheet
          mealId={swapMeal.id}
          mealLabel={`${swapMeal.slotLabel} · ${swapMeal.mealTime ?? swapMeal.planDate}`}
          onPick={applySwap}
          onClose={() => setSwapMeal(null)}
        />
      )}

      {addMealDay && (
        <AddMealDialog
          date={addMealDay.date}
          dateLabel={addMealDay.fullLabel}
          onAdd={addMeal}
          onClose={() => setAddMealDay(null)}
        />
      )}

      {deleteMeal && (
        <Dialog open onOpenChange={(open) => !open && setDeleteMeal(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove this meal?</DialogTitle>
              <DialogDescription>
                {deleteMeal.slotLabel} on {deleteMeal.planDate} —{" "}
                {deleteMeal.items.map((item) => item.name).join(", ")}. This can&apos;t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDeleteMeal(null)}>
                Keep it
              </Button>
              <Button type="button" variant="destructive" onClick={() => void confirmDeleteMeal()}>
                <Trash2Icon data-icon="inline-start" aria-hidden="true" />
                Remove meal
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {moveMeal && (
        <Dialog open onOpenChange={(open) => !open && setMoveMeal(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Move or copy meal</DialogTitle>
              <DialogDescription>
                Move this {moveMeal.slotLabel.toLowerCase()} to another slot or day — or copy it to
                another day (copies always keep the {moveMeal.slotLabel.toLowerCase()} slot).
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="move-day">Day</Label>
                <Select value={moveTargetDate} onValueChange={setMoveTargetDate}>
                  <SelectTrigger id="move-day" aria-label="Move to day">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {days.map((day) => (
                      <SelectItem key={day.date} value={day.date}>
                        {day.fullLabel}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="move-slot">Slot</Label>
                <Select
                  value={moveTargetSlot}
                  onValueChange={(value) => setMoveTargetSlot(value as MealSlot)}
                >
                  <SelectTrigger id="move-slot" aria-label="Move to slot">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MEAL_SLOTS.map((slot) => (
                      <SelectItem key={slot} value={slot}>
                        {SLOT_LABELS[slot]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setMoveMeal(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={moveTargetDate === moveMeal.planDate}
                aria-label={`Copy this meal to the ${moveTargetSlot} slot of the selected day`}
                onClick={() => {
                  const meal = moveMeal;
                  setMoveMeal(null);
                  if (meal && moveTargetDate !== meal.planDate) {
                    void copyMealToDay(meal, moveTargetDate);
                  }
                }}
              >
                <CalendarArrowDownIcon data-icon="inline-start" aria-hidden="true" />
                Copy to day
              </Button>
              <Button
                type="button"
                onClick={() => {
                  const meal = moveMeal;
                  setMoveMeal(null);
                  if (meal) void applyMove(meal, moveTargetDate, moveTargetSlot);
                }}
              >
                <CalendarArrowDownIcon data-icon="inline-start" aria-hidden="true" />
                Move here
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ---- day + meal rendering -------------------------------------------------

interface DaySectionProps {
  day: PlanDayView;
  targets: PlanTargets;
  /** The user's planned slots (from meals_per_day) — headers always render. */
  slots: MealSlot[];
  busyMealId: string | null;
  regenerating: boolean;
  editingTimeId: string | null;
  setEditingTimeId: (id: string | null) => void;
  onSaveTime: (meal: PlanMealView, value: string) => void;
  onChangeItemQuantity: (meal: PlanMealView, index: number, quantity: number) => void;
  onRemoveItem: (meal: PlanMealView, index: number) => void;
  addingFoodMealId: string | null;
  setAddingFoodMealId: (id: string | null) => void;
  pendingFood: { mealId: string; food: FoodSearchItem; quantity: number } | null;
  setPendingFood: (value: { mealId: string; food: FoodSearchItem; quantity: number } | null) => void;
  onAddFood: (meal: PlanMealView) => void;
  onSwap: (meal: PlanMealView) => void;
  onSkip: (meal: PlanMealView) => void;
  onEat: (meal: PlanMealView) => void;
  onOpenMove: (meal: PlanMealView) => void;
  onDelete: (meal: PlanMealView) => void;
  onRegenerate: (date: string) => void;
  onAddMeal: (day: PlanDayView) => void;
}

function DaySection(props: DaySectionProps) {
  const { day, targets, slots, regenerating, onRegenerate, onAddMeal } = props;
  // Live totals from the (possibly optimistically edited) meals.
  const calories = Math.round(day.meals.reduce((sum, meal) => sum + meal.calories, 0));
  const proteinG = round1(day.meals.reduce((sum, meal) => sum + meal.proteinG, 0));
  const off = isOffTarget(calories, targets.calories);

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5 text-sm font-bold">
              {day.isToday && (
                <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-primary uppercase">
                  Today
                </span>
              )}
              {day.fullLabel}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {calories} of {targets.calories} kcal · P {proteinG} of {targets.proteinG} g
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {off && <Badge variant="destructive">Off target</Badge>}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onAddMeal(day)}
              aria-label={`Add a meal on ${day.fullLabel}`}
            >
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              Add meal
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRegenerate(day.date)}
              disabled={regenerating}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                aria-hidden="true"
                className={regenerating ? "animate-spin" : undefined}
              />
              {regenerating ? "Regenerating…" : "Regenerate day"}
            </Button>
          </div>
        </div>

        {/* Every planned slot renders its header + drop zone, even when empty,
            so drag targets (and the breakfast/lunch/dinner titles) never
            disappear while rearranging meals. */}
        {slotsForDay(day, slots).map((slot) => (
          <SlotDropZone key={slot} id={`d:${day.date}:${slot}`}>
            <div className="flex items-center gap-2 px-1 pb-1.5">
              <span className="text-base" aria-hidden="true">
                {slotMeta(slot).emoji}
              </span>
              <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                {SLOT_LABELS[slot]}
              </p>
              <span
                className={cn("h-0.5 flex-1 rounded-full opacity-50", slotMeta(slot).bar)}
                aria-hidden="true"
              />
            </div>
            {day.meals.some((meal) => meal.slot === slot) ? (
              <ol className="flex flex-col gap-2">
                {day.meals
                  .filter((meal) => meal.slot === slot)
                  .sort(bySlotThenTime)
                  .map((meal) => <MealCard key={meal.id} meal={meal} {...props} />)}
              </ol>
            ) : (
              <p className="px-1 py-2 text-center text-xs text-muted-foreground">
                Nothing here yet — drop a meal or use{" "}
                <span className="font-medium">Add meal</span>.
              </p>
            )}
          </SlotDropZone>
        ))}
      </CardContent>
    </Card>
  );
}

function MealCard(props: DaySectionProps & { meal: PlanMealView }) {
  const { meal, busyMealId, editingTimeId, setEditingTimeId, onSaveTime } = props;
  const {
    onChangeItemQuantity,
    onRemoveItem,
    addingFoodMealId,
    setAddingFoodMealId,
    pendingFood,
    setPendingFood,
    onAddFood,
    onSwap,
    onSkip,
    onEat,
    onOpenMove,
    onDelete,
  } = props;
  const busy = busyMealId === meal.id;
  const status = STATUS_BADGE[meal.status] ?? STATUS_BADGE.planned;
  const pending = addingFoodMealId === meal.id ? pendingFood : null;
  const planned = meal.status === "planned";

  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-xl border-2 border-foreground/12 bg-card p-3 shadow-[2px_2px_0_0_rgba(27,31,59,0.08)]",
        busy && "opacity-70"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <DragHandle mealId={meal.id} disabled={busy} />
          {editingTimeId === meal.id ? (
            <Input
              type="time"
              autoFocus
              defaultValue={meal.mealTimeRaw ?? ""}
              className="h-7 w-28 text-xs"
              aria-label="Meal time"
              onBlur={(event) => onSaveTime(meal, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  onSaveTime(meal, (event.target as HTMLInputElement).value);
                }
                if (event.key === "Escape") setEditingTimeId(null);
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTimeId(meal.id)}
              className="rounded px-0.5 text-sm font-medium underline-offset-2 hover:underline"
              aria-label={`Change the time for this meal (currently ${meal.mealTime ?? "unset"})`}
            >
              {meal.mealTime ?? "Set time"}
            </button>
          )}
        </div>
        <Badge variant={status.variant}>{status.label}</Badge>
      </div>

      <ul className="flex flex-col gap-1.5 pl-6">
        {meal.items.map((item, index) => (
          <li key={`${item.food_id}-${index}`} className="flex items-center gap-1.5">
            <div className="flex items-center gap-1" aria-label={`Quantity of ${item.name}`}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-6"
                disabled={busy}
                aria-label={`Decrease ${item.name}`}
                onClick={() => onChangeItemQuantity(meal, index, item.quantity - 0.5)}
              >
                <MinusIcon className="size-3" aria-hidden="true" />
              </Button>
              <span className="w-9 text-center text-sm font-medium tabular-nums">
                {item.quantity}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-6"
                disabled={busy}
                aria-label={`Increase ${item.name}`}
                onClick={() => onChangeItemQuantity(meal, index, item.quantity + 0.5)}
              >
                <PlusIcon className="size-3" aria-hidden="true" />
              </Button>
            </div>
            <span className="min-w-0 flex-1 truncate text-sm">
              {item.name}
              <span className="text-muted-foreground">
                {" "}
                {item.unit} · {Math.round(item.calories)} kcal
              </span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  disabled={busy || meal.items.length === 1}
                  aria-label={`Remove ${item.name}${
                    meal.items.length === 1 ? " (a meal needs at least one item)" : ""
                  }`}
                  onClick={() => onRemoveItem(meal, index)}
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Remove from meal</TooltipContent>
            </Tooltip>
          </li>
        ))}
      </ul>

      {pending && pending.mealId === meal.id && (
        <div className="flex items-center gap-2 rounded-lg border border-dashed p-2 pl-6">
          <span className="min-w-0 flex-1 truncate text-sm">{pending.food.name}</span>
          <div className="flex items-center gap-1" aria-label={`Quantity of ${pending.food.name}`}>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-6"
              aria-label={`Decrease ${pending.food.name}`}
              onClick={() =>
                setPendingFood({
                  ...pending,
                  quantity: Math.max(0.5, Math.round((pending.quantity - 0.5) * 2) / 2),
                })
              }
            >
              <MinusIcon className="size-3" aria-hidden="true" />
            </Button>
            <span className="w-9 text-center text-sm font-medium tabular-nums">
              {pending.quantity}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-6"
              aria-label={`Increase ${pending.food.name}`}
              onClick={() =>
                setPendingFood({
                  ...pending,
                  quantity: Math.min(20, Math.round((pending.quantity + 0.5) * 2) / 2),
                })
              }
            >
              <PlusIcon className="size-3" aria-hidden="true" />
            </Button>
          </div>
          <Button type="button" size="sm" onClick={() => onAddFood(meal)}>
            Add
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setPendingFood(null);
              setAddingFoodMealId(null);
            }}
          >
            Cancel
          </Button>
        </div>
      )}

      {addingFoodMealId === meal.id && !pending && (
        <div className="pl-6">
          <FoodSearch
            hintText="Pick a food, set the quantity, then Add."
            addCustomLabel={personalFoodLabel}
            onAddCustom={createPersonalFood}
            onSelect={(food) => setPendingFood({ mealId: meal.id, food, quantity: 1 })}
          />
        </div>
      )}

      <p className="pl-6 text-xs text-muted-foreground tabular-nums">
        {meal.calories} kcal · P {meal.proteinG} g · C {meal.carbsG} g · F {meal.fatG} g
      </p>
      {meal.note && <p className="pl-6 text-xs text-muted-foreground italic">{meal.note}</p>}

      <div className="flex flex-wrap items-center gap-1 pl-6">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onSwap(meal)}>
          <ShuffleIcon data-icon="inline-start" aria-hidden="true" />
          Swap
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            setPendingFood(null);
            setAddingFoodMealId(addingFoodMealId === meal.id ? null : meal.id);
          }}
        >
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          Add food
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={`Move this ${meal.slotLabel} to another slot, or copy it to another day`}
          onClick={() => onOpenMove(meal)}
        >
          <CalendarArrowDownIcon data-icon="inline-start" aria-hidden="true" />
          Move or copy
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 text-destructive hover:text-destructive"
          disabled={busy}
          aria-label={`Remove this ${meal.slotLabel} meal`}
          onClick={() => onDelete(meal)}
        >
          <Trash2Icon className="size-4" aria-hidden="true" />
        </Button>
      </div>

      {/* Track what I ate (same as the dashboard): following the plan is one of
          the two ways a meal gets into the day's log. */}
      {planned && (
        <div className="flex items-center gap-1 pl-6">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onEat(meal)}
            aria-label="I ate this — log this planned meal as eaten"
          >
            <CheckIcon data-icon="inline-start" aria-hidden="true" />
            I ate this
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onSkip(meal)}
            aria-label="Skip this meal"
          >
            <CircleSlashIcon data-icon="inline-start" aria-hidden="true" />
            Skip
          </Button>
        </div>
      )}
    </li>
  );
}
