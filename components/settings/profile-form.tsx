"use client";

import { useMemo, useState } from "react";
import { XIcon } from "lucide-react";
import { toast } from "sonner";
import {
  ACTIVITY_LEVELS,
  BUDGETS,
  DIET_TYPES,
  GENDERS,
  GOALS,
  LABELS,
  REGIONS,
  onboardingSchema,
} from "@/lib/validators/onboarding";
import { calculateBmi } from "@/lib/nutrition/targets";
import { TagInput } from "@/components/onboarding/wizard";
import { FoodSearch } from "@/components/FoodSearch";
import { GeneratePlanButton } from "@/components/targets/generate-plan-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Settings profile editor (PRD 5.12). Reuses the onboarding Zod schema and
 * safety rules; saves through POST /api/profile (which recalculates and
 * stores targets). The user then chooses whether to regenerate the plan.
 */

export interface SettingsProfile {
  name: string | null;
  age: number | null;
  gender: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  goal: string | null;
  activity_level: string | null;
  diet_type: string | null;
  region: string | null;
  meals_per_day: number | null;
  allergies: string[] | null;
  disliked_foods: string[] | null;
  budget: string | null;
}

interface FormState {
  name: string;
  age: string;
  gender: string;
  height_cm: string;
  weight_kg: string;
  goal: string;
  activity_level: string;
  diet_type: string;
  region: string;
  meals_per_day: string;
  allergies: string[];
  disliked_foods: string[];
  budget: string;
}

interface SavedTargets {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

function toFormState(profile: SettingsProfile): FormState {
  return {
    name: profile.name ?? "",
    age: profile.age != null ? String(profile.age) : "",
    gender: profile.gender ?? "",
    height_cm: profile.height_cm != null ? String(profile.height_cm) : "",
    weight_kg: profile.weight_kg != null ? String(profile.weight_kg) : "",
    goal: profile.goal ?? "",
    activity_level: profile.activity_level ?? "",
    diet_type: profile.diet_type ?? "",
    region: profile.region ?? "",
    meals_per_day:
      profile.meals_per_day != null && profile.meals_per_day >= 3
        ? String(profile.meals_per_day)
        : "",
    allergies: profile.allergies ?? [],
    disliked_foods: profile.disliked_foods ?? [],
    budget: profile.budget ?? "",
  };
}

export function ProfileForm({ profile }: { profile: SettingsProfile }) {
  const [form, setForm] = useState<FormState>(() => toFormState(profile));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savedTargets, setSavedTargets] = useState<SavedTargets | null>(null);

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }

  // Same safety rules as onboarding: under 18 or BMI < 18.5 cannot lose weight.
  const ageNum = Number(form.age);
  const heightNum = Number(form.height_cm);
  const weightNum = Number(form.weight_kg);
  const bmi =
    heightNum > 0 && weightNum > 0 ? calculateBmi(weightNum, heightNum) : null;
  const loseBlocked =
    (Number.isFinite(ageNum) && ageNum > 0 && ageNum < 18) || (bmi !== null && bmi < 18.5);
  const loseBlockedReason = useMemo(() => {
    if (Number.isFinite(ageNum) && ageNum > 0 && ageNum < 18)
      return "You're under 18, so NutrifyMe only supports the Maintain goal.";
    if (bmi !== null && bmi < 18.5)
      return `Your BMI is ${bmi.toFixed(1)} — below the healthy range, so weight loss isn't offered.`;
    return null;
  }, [ageNum, bmi]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setServerError(null);
    setNotice(null);

    // Mirror the server rule: under-18 lose_weight is silently upgraded.
    let payload = { ...form };
    if (loseBlocked && payload.goal === "lose_weight") {
      payload = { ...payload, goal: "maintain" };
      setForm(payload);
      setNotice("Your goal was set to Maintain — weight loss isn't safe with your current details.");
    }

    const parsed = onboardingSchema.safeParse(payload);
    if (!parsed.success) {
      const byField: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? "");
        if (!byField[field]) byField[field] = issue.message;
      }
      setErrors(byField);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: { targets?: SavedTargets }; error?: string | null }
        | null;
      if (!response.ok || !json || json.error) {
        const message = json?.error ?? "We couldn't save your profile. Please try again.";
        setServerError(message);
        toast.error(message);
        return;
      }
      if (json.data?.targets) setSavedTargets(json.data.targets);
      toast.success("Profile saved — targets updated.");
    } catch {
      const message = "Network problem — please check your connection and try again.";
      setServerError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }

  const numberField = (
    key: "age" | "height_cm" | "weight_kg",
    label: string,
    props: { min: number; max: number; placeholder: string; id: string }
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={props.id}>{label}</Label>
      <Input
        id={props.id}
        type="number"
        inputMode="decimal"
        min={props.min}
        max={props.max}
        value={form[key]}
        onChange={(e) => setField(key, e.target.value)}
        placeholder={props.placeholder}
        aria-invalid={!!errors[key]}
      />
      {errors[key] && <p className="text-xs text-destructive">{errors[key]}</p>}
    </div>
  );

  const selectField = (
    key: keyof FormState,
    label: string,
    values: readonly string[],
    labels: Record<string, string>,
    placeholder: string
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={form[key] as string} onValueChange={(v) => setField(key, v as FormState[typeof key])}>
        <SelectTrigger className="w-full" aria-invalid={!!errors[key]}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {values.map((value) => (
            <SelectItem key={value} value={value} disabled={value === "lose_weight" && loseBlocked}>
              {labels[value]}
              {value === "lose_weight" && loseBlocked ? " (not available for you)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {errors[key] && <p className="text-xs text-destructive">{errors[key]}</p>}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {serverError && (
        <p
          role="alert"
          className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
        >
          {serverError}
        </p>
      )}
      {notice && (
        <p className="rounded-xl border-2 border-mustard/60 bg-mustard/15 px-3 py-2 text-sm font-semibold text-navy">
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="settings-name">Name</Label>
        <Input
          id="settings-name"
          value={form.name}
          onChange={(e) => setField("name", e.target.value)}
          aria-invalid={!!errors.name}
        />
        {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {numberField("age", "Age", { min: 14, max: 80, placeholder: "25", id: "settings-age" })}
        {selectField("gender", "Gender", GENDERS, LABELS.gender, "Select")}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {numberField("height_cm", "Height (cm)", { min: 100, max: 250, placeholder: "165", id: "settings-height" })}
        {numberField("weight_kg", "Weight (kg)", { min: 25, max: 300, placeholder: "60", id: "settings-weight" })}
      </div>

      {selectField("goal", "Goal", GOALS, LABELS.goal, "Choose your goal")}
      {loseBlockedReason && form.goal === "lose_weight" && (
        <p className="text-xs text-muted-foreground">{loseBlockedReason}</p>
      )}
      {selectField("activity_level", "Activity level", ACTIVITY_LEVELS, LABELS.activity_level, "Choose")}

      <div className="grid grid-cols-2 gap-3">
        {selectField("diet_type", "Diet type", DIET_TYPES, LABELS.diet_type, "Select")}
        {selectField(
          "meals_per_day",
          "Meals per day",
          ["3", "4", "5"],
          { "3": "3 meals", "4": "4 meals", "5": "5 meals" },
          "Select"
        )}
      </div>
      {selectField("region", "Region", REGIONS, LABELS.region, "Choose")}
      {selectField("budget", "Grocery budget", BUDGETS, LABELS.budget, "Select")}

      <TagInput
        label="Allergies"
        hint="we will never include these"
        values={form.allergies}
        onChange={(v) => setField("allergies", v)}
        placeholder="Type an allergy and press Enter"
      />

      {/* Disliked foods: pick from the foods database via search (Task 5). */}
      <div className="flex flex-col gap-1.5">
        <Label>Foods you dislike</Label>
        {form.disliked_foods.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {form.disliked_foods.map((food) => (
              <span
                key={food}
                className="inline-flex items-center gap-1 rounded-full border-2 border-foreground/15 bg-muted/60 py-0.5 pr-1 pl-2.5 text-xs font-medium"
              >
                {food}
                <button
                  type="button"
                  aria-label={`Remove ${food}`}
                  className="rounded-full p-0.5 hover:bg-accent"
                  onClick={() =>
                    setField(
                      "disliked_foods",
                      form.disliked_foods.filter((f) => f !== food)
                    )
                  }
                >
                  <XIcon className="size-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <FoodSearch
          placeholder="Search a food to dislike, e.g. karela"
          hintText="Pick a food from the database and we'll avoid suggesting it."
          onSelect={(food) => {
            if (!form.disliked_foods.some((f) => f.toLowerCase() === food.name.toLowerCase())) {
              setField("disliked_foods", [...form.disliked_foods, food.name]);
            }
          }}
        />
      </div>

      <Button type="submit" disabled={submitting} className="self-start">
        {submitting ? "Saving…" : "Save profile"}
      </Button>

      {savedTargets && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border-2 border-teal/40 bg-teal/10 p-4"
        >
          <div>
            <p className="font-medium">Your targets changed. Regenerate your plan to match.</p>
            <p className="mt-1 text-sm text-muted-foreground tabular-nums">
              {savedTargets.calories} kcal · P {savedTargets.protein_g} g · C {savedTargets.carbs_g} g ·
              F {savedTargets.fat_g} g · fibre {savedTargets.fibre_g} g
            </p>
          </div>
          <GeneratePlanButton label="Regenerate plan" />
        </div>
      )}
    </form>
  );
}
