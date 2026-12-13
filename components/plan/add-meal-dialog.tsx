"use client";

import { useState } from "react";
import { MinusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { FoodSearch, type FoodSearchItem } from "@/components/FoodSearch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { MEAL_SLOTS, SLOT_LABELS, DEFAULT_MEAL_TIMES, type MealSlot } from "@/lib/ai/schemas";
import { createPersonalFood, personalFoodLabel } from "@/lib/personal-foods";
import { roundToHalf } from "@/lib/nutrition/totals";

/**
 * "Add meal" dialog (PRD 5.5, Day 4): pick a slot and time, search foods with
 * quantity steppers, then hand the payload to the plan view which POSTs it.
 * Foods missing from the shared database can be added as personal foods
 * (AI-estimated, saved for future searches — same flow as snap/type).
 * Nutrients are computed server-side; this dialog only collects ids + amounts.
 */

export interface AddMealPayload {
  plan_date: string;
  slot: MealSlot;
  meal_time?: string;
  note?: string;
  items: { food_id: string; quantity: number }[];
}

export function AddMealDialog({
  date,
  dateLabel,
  onAdd,
  onClose,
}: {
  date: string;
  dateLabel: string;
  onAdd: (payload: AddMealPayload) => Promise<boolean>;
  onClose: () => void;
}) {
  const [slot, setSlot] = useState<MealSlot>("breakfast");
  const [time, setTime] = useState(DEFAULT_MEAL_TIMES.breakfast);
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<{ food: FoodSearchItem; quantity: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (picked.length === 0) {
      setError("Add at least one food.");
      return;
    }
    setError(null);
    setSaving(true);
    const ok = await onAdd({
      plan_date: date,
      slot,
      meal_time: time || undefined,
      note: note.trim() || undefined,
      items: picked.map((entry) => ({ food_id: entry.food.id, quantity: entry.quantity })),
    });
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a meal — {dateLabel}</DialogTitle>
          <DialogDescription>Pick the slot and time, then add foods.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="add-meal-slot">Meal</Label>
              <Select
                value={slot}
                onValueChange={(value) => {
                  const next = value as MealSlot;
                  setSlot(next);
                  setTime((current) =>
                    current === DEFAULT_MEAL_TIMES[slot] ? DEFAULT_MEAL_TIMES[next] : current
                  );
                }}
              >
                <SelectTrigger id="add-meal-slot" aria-label="Meal slot">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MEAL_SLOTS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {SLOT_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="add-meal-time">Time</Label>
              <Input
                id="add-meal-time"
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
          </div>

          <ul className="flex flex-col gap-2">
            {picked.map((entry, index) => (
              <li key={entry.food.id} className="flex items-center gap-2 rounded-lg border p-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{entry.food.name}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {Math.round(entry.food.calories * entry.quantity)} kcal · 1{" "}
                    {entry.food.serving_unit}
                    {entry.food.serving_grams ? ` (${entry.food.serving_grams} g)` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Decrease ${entry.food.name}`}
                    onClick={() =>
                      setPicked((current) =>
                        current.map((other, i) =>
                          i === index
                            ? { ...other, quantity: Math.max(0.5, roundToHalf(other.quantity - 0.5)) }
                            : other
                        )
                      )
                    }
                  >
                    <MinusIcon />
                  </Button>
                  <span className="w-8 text-center text-sm tabular-nums">{entry.quantity}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Increase ${entry.food.name}`}
                    onClick={() =>
                      setPicked((current) =>
                        current.map((other, i) =>
                          i === index
                            ? { ...other, quantity: Math.min(20, roundToHalf(other.quantity + 0.5)) }
                            : other
                        )
                      )
                    }
                  >
                    <PlusIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${entry.food.name}`}
                    onClick={() => setPicked((current) => current.filter((_, i) => i !== index))}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          <FoodSearch
            hintText="Search a food to add — it starts at 1 serving. Not in the list? Add it as your own food."
            addCustomLabel={personalFoodLabel}
            onAddCustom={createPersonalFood}
            onSelect={(food) =>
              setPicked((current) =>
                current.some((entry) => entry.food.id === food.id)
                  ? current
                  : [...current, { food, quantity: 1 }]
              )
            }
          />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-meal-note">Note (optional)</Label>
            <Input
              id="add-meal-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="e.g. light dinner before the walk"
              maxLength={300}
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={saving}>
              {saving ? "Adding…" : "Add meal"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
