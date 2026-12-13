"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftIcon,
  CheckIcon,
  HeartIcon,
  MinusIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { FoodSearch, type FoodSearchItem } from "@/components/FoodSearch";
import { ConfettiBurst } from "@/components/festive/confetti";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MEAL_SLOTS, SLOT_LABELS, type MealSlot } from "@/lib/ai/schemas";
import { defaultSlotForNow, toISODate } from "@/lib/dates";
import { createPersonalFood, personalFoodLabel } from "@/lib/personal-foods";
import { itemNutrients, roundToHalf, sumNutrients } from "@/lib/nutrition/totals";

/**
 * The confirm screen (PRD 5.6 step 7): never auto-saves AI guesses. Every
 * item is editable (0.5-step quantity, change food, delete), unmatched items
 * must be resolved, low-confidence rows are highlighted amber, and totals
 * recompute live from the matched food rows in the browser.
 */

export interface ConfirmFood {
  id: string;
  name: string;
  serving_unit: string;
  serving_grams: number | null;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

/** The AI's rough per-serving nutrients for an unmatched detected dish (PRD
 * 5.6 personal foods). Only ever offered for saving with the user's consent. */
export interface NutrientEstimate {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface ConfirmItem {
  key: string;
  food: ConfirmFood | null;
  quantity: number;
  unit: string;
  confidence: number;
  detectedName: string;
  unitWarning: string | null;
  estimate: NutrientEstimate | null;
}

export interface ConfirmSource {
  source: "photo" | "text";
  photoPath: string | null;
  photoUrl: string | null;
  items: ConfirmItem[];
  notes: string;
  /** Meal slot the user stated in the text ("evening snack"), when detected. */
  slotHint: MealSlot | null;
}

export interface SavedResult {
  totals: { calories: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number };
}

const LOW_CONFIDENCE = 0.6;

function foodFromSearchItem(food: FoodSearchItem): ConfirmFood {
  return {
    id: food.id,
    name: food.name,
    serving_unit: food.serving_unit,
    serving_grams: food.serving_grams,
    calories: food.calories,
    protein_g: food.protein_g,
    carbs_g: food.carbs_g,
    fat_g: food.fat_g,
    fibre_g: food.fibre_g,
  };
}

function ItemRow({
  item,
  index,
  onChange,
  onDelete,
  onSavedToMyFoods,
}: {
  item: ConfirmItem;
  index: number;
  onChange: (next: ConfirmItem) => void;
  onDelete: () => void;
  /** Confirms saving the unknown dish to the user's personal food list. */
  onSavedToMyFoods: () => Promise<void>;
}) {
  const [picking, setPicking] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const rowNutrients = item.food ? itemNutrients(item.food, item.quantity) : null;
  const lowConfidence = item.confidence < LOW_CONFIDENCE;

  async function saveToMyFoods() {
    if (!item.estimate) return;
    setSavingPersonal(true);
    setPersonalError(null);
    try {
      await onSavedToMyFoods();
    } catch (error) {
      setPersonalError(
        error instanceof Error && error.message
          ? error.message
          : "We couldn't save that food. Please try again."
      );
    } finally {
      setSavingPersonal(false);
    }
  }

  return (
    <li
      className={`flex flex-col gap-2 rounded-xl border-2 p-3 ${
        !item.food || lowConfidence
          ? "border-mustard/70 bg-mustard/10"
          : "border-foreground/12 bg-card"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">
            {item.food ? item.food.name : item.detectedName}
          </p>
          <p className="text-xs text-muted-foreground">
            Detected as &ldquo;{item.detectedName}&rdquo;
            {item.confidence > 0 ? ` · ${Math.round(item.confidence * 100)}% sure` : ""}
          </p>
        </div>
        {rowNutrients && (
          <span className="rounded-lg border-2 border-foreground/10 bg-muted px-2 py-0.5 text-sm font-semibold tabular-nums">
            {rowNutrients.calories} kcal
          </span>
        )}
      </div>

      {!item.food ? (
        <div className="flex flex-col gap-1.5">
          <p className="flex items-start gap-1 text-xs font-semibold text-navy">
            <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            Not in our food list — keep it for next time, or pick a replacement below.
          </p>
          {item.estimate && !savingPersonal && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => void saveToMyFoods()}
                disabled={savingPersonal}
              >
                <HeartIcon data-icon="inline-start" aria-hidden="true" />
                Save to my foods
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                ≈ {item.estimate.calories} kcal / 1 {item.unit} · auto-detected next time
              </span>
            </div>
          )}
          {savingPersonal && (
            <p className="text-xs text-muted-foreground" role="status">
              Saving to my foods…
            </p>
          )}
          {personalError && (
            <p role="alert" className="text-xs text-destructive">
              {personalError}
            </p>
          )}
        </div>
      ) : null}
      {item.food && lowConfidence && (
        <p className="flex items-start gap-1 text-xs font-semibold text-navy">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Please check — we&apos;re not too sure about this one.
        </p>
      )}
      {item.unitWarning && (
        <p className="flex items-start gap-1 text-xs font-semibold text-navy">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {item.unitWarning}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {item.food && (
          <>
            <div className="flex items-center gap-1" aria-label={`Quantity for ${item.food.name}`}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => onChange({ ...item, quantity: Math.max(0.5, roundToHalf(item.quantity - 0.5)) })}
                aria-label="Decrease quantity"
              >
                <MinusIcon aria-hidden="true" />
              </Button>
              <Input
                type="number"
                inputMode="decimal"
                min={0.5}
                step={0.5}
                value={item.quantity}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value > 0) {
                    onChange({ ...item, quantity: Math.min(20, roundToHalf(value)) });
                  }
                }}
                className="w-16 text-center tabular-nums"
                aria-label="Quantity"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => onChange({ ...item, quantity: Math.min(20, roundToHalf(item.quantity + 0.5)) })}
                aria-label="Increase quantity"
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            </div>
            <span className="text-sm text-muted-foreground">{item.food.serving_unit}</span>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => setPicking((value) => !value)}>
            Change
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDelete}
            aria-label={`Delete ${item.food ? item.food.name : item.detectedName}`}
          >
            <Trash2Icon aria-hidden="true" />
          </Button>
        </div>
      </div>

      {picking && (
        <FoodSearch
          placeholder="Search a replacement from our food list…"
          hintText="Pick the closest match — quantity stays as set."
          onSelect={(food) => {
            onChange({
              ...item,
              food: foodFromSearchItem(food),
              unit: food.serving_unit,
              unitWarning: null,
              confidence: Math.max(item.confidence, 1),
            });
            setPicking(false);
          }}
        />
      )}
      <span className="sr-only">Item {index + 1}</span>
    </li>
  );
}

export function ConfirmScreen({
  data,
  onSaved,
  onCancel,
}: {
  data: ConfirmSource;
  onSaved: (result: SavedResult) => void;
  onCancel: () => void;
}) {
  const [items, setItems] = useState<ConfirmItem[]>(data.items);
  // Mounted only after a user action, so new Date() here is client-side.
  const [date, setDate] = useState(() => toISODate(new Date()));
  const [slot, setSlot] = useState<MealSlot>(() =>
    data.slotHint && MEAL_SLOTS.includes(data.slotHint)
      ? data.slotHint
      : defaultSlotForNow(new Date().getHours())
  );
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const totals = useMemo(
    () =>
      sumNutrients(
        items.flatMap((item) => (item.food ? [itemNutrients(item.food, item.quantity)] : []))
      ),
    [items]
  );
  const allMatched = items.length > 0 && items.every((item) => item.food);

  function updateItem(index: number, next: ConfirmItem) {
    setItems((current) => current.map((item, i) => (i === index ? next : item)));
  }

  /** Maps a saved user_food row to a confirm food. */
  function userFoodToConfirm(food: FoodSearchItem): ConfirmFood {
    return foodFromSearchItem(food);
  }

  /** Keeps an unknown detected dish: saved with the analysis' own estimate. */
  async function saveItemToMyFoods(item: ConfirmItem, index: number) {
    if (!item.estimate) throw new Error("We don't have an estimate for this food yet.");
    const response = await fetch("/api/user-foods", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: item.detectedName,
        serving_unit: item.unit,
        nutrients: item.estimate,
      }),
    });
    const json = (await response.json().catch(() => null)) as
      | { data?: FoodSearchItem; error?: string | null }
      | null;
    if (!response.ok || !json || json.error || !json.data) {
      throw new Error(json?.error ?? "We couldn't save that food. Please try again.");
    }
    updateItem(index, {
      ...item,
      food: userFoodToConfirm(json.data),
      unit: json.data.serving_unit,
      unitWarning: null,
    });
  }

  /** "Add as new food" from a typed search that didn't match anything. */
  const addCustomFood = createPersonalFood;

  async function save() {
    setSaveError(null);
    setSaving(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("You're offline. Please reconnect and try again.");
      }
      const response = await fetch("/api/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          slot,
          source: data.source,
          ...(data.photoPath ? { photo_path: data.photoPath } : {}),
          items: items
            .filter((item) => item.food)
            .map((item) => ({
              food_id: item.food!.id,
              quantity: item.quantity,
              confidence: item.confidence,
            })),
        }),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: { totals: SavedResult["totals"] }; error?: string | null }
        | null;
      if (!response.ok || !json || json.error || !json.data) {
        throw new Error(json?.error ?? "We couldn't save your log. Please try again.");
      }
      onSaved({ totals: json.data.totals });
    } catch (caught) {
      setSaveError(
        caught instanceof Error ? caught.message : "We couldn't save your log. Please try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Check your meal</CardTitle>
          <CardDescription>
            Edit anything that looks wrong, then save. Nothing is saved until you tap Save.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.photoUrl && (
            /* Signed URL to the private bucket — the only way the photo is shown. */
            <img
              src={data.photoUrl}
              alt="The meal photo you uploaded"
              className="max-h-72 w-full rounded-2xl border-2 border-foreground/20 object-cover"
            />
          )}
          {data.notes && <p className="text-xs italic text-muted-foreground">{data.notes}</p>}

          <ul className="flex flex-col gap-3">
            {items.map((item, index) => (
              <ItemRow
                key={item.key}
                item={item}
                index={index}
                onChange={(next) => updateItem(index, next)}
                onDelete={() => setItems((current) => current.filter((_, i) => i !== index))}
                onSavedToMyFoods={() => saveItemToMyFoods(item, index)}
              />
            ))}
          </ul>

          {adding ? (
            <FoodSearch
              hintText="Search the food to add — it starts at 1 serving."
              addCustomLabel={personalFoodLabel}
              onAddCustom={addCustomFood}
              onSelect={(food) => {
                setItems((current) => [
                  ...current,
                  {
                    key: crypto.randomUUID(),
                    food: foodFromSearchItem(food),
                    quantity: 1,
                    unit: food.serving_unit,
                    confidence: 1,
                    detectedName: food.name,
                    unitWarning: null,
                    estimate: null,
                  },
                ]);
                setAdding(false);
              }}
            />
          ) : (
            <Button type="button" variant="outline" className="self-start" onClick={() => setAdding(true)}>
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              Add item
            </Button>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="log-date">Date</Label>
              <Input
                id="log-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="log-slot">Meal</Label>
              <Select value={slot} onValueChange={(value) => setSlot(value as MealSlot)}>
                <SelectTrigger id="log-slot" aria-label="Meal slot">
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
          </div>

          <div className="rounded-xl border-2 border-foreground/15 bg-secondary/20 px-3.5 py-3 text-sm">
            <p className="font-heading text-xl font-extrabold tabular-nums">
              {totals.calories} kcal total
            </p>
            <p className="text-xs font-medium text-muted-foreground tabular-nums">
              Protein {totals.protein_g} g · Carbs {totals.carbs_g} g · Fat {totals.fat_g} g · Fibre{" "}
              {totals.fibre_g} g
            </p>
          </div>

          {saveError && (
            <p
              role="alert"
              className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
            >
              {saveError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={save} disabled={saving || !allMatched || !date}>
              <CheckIcon data-icon="inline-start" aria-hidden="true" />
              {saving ? "Saving…" : "Save log"}
            </Button>
            <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              Back
            </Button>
          </div>
          {!allMatched && items.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Pick a food for every &ldquo;not in database&rdquo; item (or delete it) to enable Save.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SavedScreen({
  result,
  onLogAnother,
}: {
  result: SavedResult;
  onLogAnother: () => void;
}) {
  return (
    <>
      <ConfettiBurst show />
      <Card className="overflow-hidden border-teal/60">
        <CardHeader className="grid-cols-[auto_1fr] items-start gap-3">
          <span
            className="grid size-12 shrink-0 place-items-center rounded-xl border-2 border-foreground/20 bg-teal/15 text-2xl"
            aria-hidden="true"
          >
            🎉
          </span>
          <div className="flex flex-col gap-1">
            <CardTitle>Logged!</CardTitle>
            <CardDescription>
              {result.totals.calories} kcal · P {result.totals.protein_g} g · C{" "}
              {result.totals.carbs_g} g · F {result.totals.fat_g} g added to today&apos;s totals.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button type="button" onClick={onLogAnother}>
            Log another meal
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
        </CardContent>
      </Card>
    </>
  );
}
