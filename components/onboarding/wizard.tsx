"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ActivityIcon,
  CheckIcon,
  PlusIcon,
  TargetIcon,
  UserRoundIcon,
  UtensilsCrossedIcon,
  XIcon,
} from "lucide-react";
import {
  ACTIVITY_LEVELS,
  BUDGETS,
  DIET_TYPES,
  GENDERS,
  GOALS,
  LABELS,
  REGIONS,
  STEP_FIELDS,
  onboardingSchema,
} from "@/lib/validators/onboarding";
import { calculateBmi } from "@/lib/nutrition/targets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const STEP_TITLES = ["About you", "Your goal", "Your lifestyle", "Food habits"];

const STEP_META = [
  { icon: UserRoundIcon, blurb: "The basics" },
  { icon: TargetIcon, blurb: "Where you're headed" },
  { icon: ActivityIcon, blurb: "How you move" },
  { icon: UtensilsCrossedIcon, blurb: "Your kitchen" },
] as const;

interface FormState {
  name: string;
  age: string;
  gender: string;
  height_cm: string;
  weight_kg: string;
  goal: string;
  target_weight_kg: string;
  activity_level: string;
  diet_type: string;
  region: string;
  meals_per_day: string;
  allergies: string[];
  disliked_foods: string[];
  budget: string;
}

const INITIAL_STATE: FormState = {
  name: "",
  age: "",
  gender: "",
  height_cm: "",
  weight_kg: "",
  goal: "",
  target_weight_kg: "",
  activity_level: "",
  diet_type: "",
  region: "",
  meals_per_day: "",
  allergies: [],
  disliked_foods: [],
  budget: "",
};

const COMMON_ALLERGENS = ["Peanuts", "Tree nuts", "Milk", "Egg", "Soy", "Wheat", "Fish", "Shellfish"];

export function TagInput({
  label,
  hint,
  values,
  onChange,
  placeholder,
  suggestions,
}: {
  label: string;
  hint?: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  suggestions?: readonly string[];
}) {
  const [draft, setDraft] = useState("");

  function add(value: string) {
    const clean = value.trim();
    if (!clean) return;
    if (values.some((v) => v.toLowerCase() === clean.toLowerCase())) {
      setDraft("");
      return;
    }
    onChange([...values, clean]);
    setDraft("");
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label>
        {label}
        {hint && <span className="ml-1 font-normal text-muted-foreground">({hint})</span>}
      </Label>
      {values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {values.map((v) => (
            <span
              key={v}
              className="inline-flex items-center gap-1 rounded-full border-2 border-foreground/15 bg-muted/60 py-0.5 pr-1 pl-2.5 text-xs font-medium"
            >
              {v}
              <button
                type="button"
                aria-label={`Remove ${v}`}
                className="rounded-full p-0.5 hover:bg-accent"
                onClick={() => onChange(values.filter((x) => x !== v))}
              >
                <XIcon className="size-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
            }
          }}
          placeholder={placeholder}
        />
        <Button type="button" variant="outline" size="icon" onClick={() => add(draft)}>
          <PlusIcon aria-hidden="true" />
          <span className="sr-only">Add</span>
        </Button>
      </div>
      {suggestions && values.length === 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              className="min-h-8 rounded-full border-2 border-foreground/20 bg-card px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-secondary/25 hover:text-foreground"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function OnboardingWizard({ defaultName }: { defaultName?: string }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<FormState>({
    ...INITIAL_STATE,
    name: defaultName ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key as string];
      return next;
    });
  }

  // Safety-rule inputs, parsed for the live notices on the goal step.
  const ageNum = Number(form.age);
  const heightNum = Number(form.height_cm);
  const weightNum = Number(form.weight_kg);
  const ageValid = Number.isFinite(ageNum) && ageNum > 0;
  const bmiValid =
    Number.isFinite(heightNum) && heightNum > 0 && Number.isFinite(weightNum) && weightNum > 0;
  const bmi = bmiValid ? calculateBmi(weightNum, heightNum) : null;
  const goalForced = useMemo(() => {
    if (ageValid && ageNum < 18) return "under_18" as const;
    if (bmi !== null && bmi < 18.5) return "low_bmi" as const;
    return null;
  }, [ageValid, ageNum, bmi]);

  /** Validate the whole schema; keep only the errors for the given step's fields. */
  function errorsForStep(formToCheck: FormState, current: number): Record<string, string> {
    const stepFields = STEP_FIELDS[current] as readonly string[];
    const parsed = onboardingSchema.safeParse(formToCheck);
    if (parsed.success) return {};
    const nextErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "");
      if (stepFields.includes(field) && !nextErrors[field]) {
        nextErrors[field] = issue.message;
      }
    }
    return nextErrors;
  }

  async function submitProfile(finalForm: FormState) {
    setServerError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(finalForm),
      });
      const json = (await response.json().catch(() => null)) as
        | { data: unknown; error: string | null }
        | null;

      if (!response.ok || !json || json.error) {
        setServerError(
          json?.error ?? "We couldn't save your profile. Please try again."
        );
        return;
      }

      router.push("/targets");
      router.refresh();
    } catch {
      setServerError("Network problem — please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleNext() {
    setNotice(null);
    setServerError(null);

    // Safety rules on the goal step: force "maintain" where weight loss is unsafe.
    let current = form;
    if (step === 1 && goalForced && form.goal === "lose_weight") {
      current = { ...form, goal: "maintain" };
      setForm(current);
      setNotice(
        goalForced === "under_18"
          ? "You're under 18, so NutrifyMe has set your goal to Maintain — weight loss isn't recommended at your age."
          : "Your BMI is under 18.5, so weight loss isn't safe. We've set your goal to Maintain instead."
      );
    }

    // Validate the whole schema; show this step's errors, or jump back to
    // whichever earlier step has a problem when submitting from the last step.
    const stepErrors = errorsForStep(current, step);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      return;
    }

    if (step === STEP_TITLES.length - 1) {
      const full = onboardingSchema.safeParse(current);
      if (!full.success) {
        const byField: Record<string, string> = {};
        for (const issue of full.error.issues) {
          const field = String(issue.path[0] ?? "");
          if (!byField[field]) byField[field] = issue.message;
        }
        setErrors(byField);
        for (let s = 0; s < STEP_FIELDS.length; s++) {
          const stepFields = STEP_FIELDS[s] as readonly string[];
          if (stepFields.some((f) => byField[f])) {
            setStep(s);
            return;
          }
        }
        return;
      }
      void submitProfile(current);
      return;
    }

    setStep(step + 1);
  }

  function handleBack() {
    setNotice(null);
    if (step > 0) setStep(step - 1);
  }

  const goalSelect = (
    <Select
      value={form.goal}
      onValueChange={(v) => setField("goal", v)}
      disabled={submitting}
    >
      <SelectTrigger className="w-full" aria-invalid={!!errors.goal}>
        <SelectValue placeholder="Choose your goal" />
      </SelectTrigger>
      <SelectContent>
        {GOALS.map((g) => (
          <SelectItem key={g} value={g} disabled={g === "lose_weight" && goalForced !== null}>
            {LABELS.goal[g]}
            {g === "lose_weight" && goalForced !== null ? " (not recommended for you)" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 lg:grid lg:grid-cols-[230px_1fr] lg:items-start lg:gap-8">
      <aside className="festive-panel hidden flex-col gap-5 rounded-2xl border-2 border-foreground bg-card p-5 shadow-[4px_4px_0_0_var(--foreground)] lg:flex">
        <div className="flex flex-col gap-0.5">
          <p className="text-[11px] font-bold tracking-wide text-primary uppercase">Your setup</p>
          <p className="font-heading text-lg font-extrabold">Two minutes, that&apos;s it.</p>
        </div>
        <ol className="flex flex-col gap-1.5">
          {STEP_TITLES.map((title, index) => {
            const Icon = STEP_META[index].icon;
            const active = index === step;
            const done = index < step;
            return (
              <li
                key={title}
                aria-current={active ? "step" : undefined}
                className={`flex items-center gap-2.5 rounded-xl border-2 px-2.5 py-2 ${
                  active
                    ? "border-foreground bg-secondary/40 text-foreground shadow-[2px_2px_0_0_var(--foreground)]"
                    : "border-transparent text-muted-foreground"
                }`}
              >
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-full border-2 ${
                    done
                      ? "border-teal bg-teal text-cream"
                      : active
                        ? "border-foreground bg-card"
                        : "border-foreground/15 bg-muted"
                  }`}
                  aria-hidden="true"
                >
                  {done ? <CheckIcon className="size-4" /> : <Icon className="size-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">{title}</span>
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    {STEP_META[index].blurb}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="mt-auto rounded-xl border-2 border-foreground/15 bg-secondary/20 p-3 text-xs font-medium text-muted-foreground">
          Everything here tunes your targets and the meals we suggest — you can change it
          later in Settings.
        </p>
      </aside>

      <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 rounded-2xl border-2 border-foreground/15 bg-card/80 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-heading text-2xl font-extrabold">Set up your profile</h1>
          <span className="rounded-full border-2 border-foreground/15 bg-muted px-2.5 py-0.5 text-xs font-bold">
            Step {step + 1} of {STEP_TITLES.length}
          </span>
        </div>
        <Progress
          value={((step + 1) / STEP_TITLES.length) * 100}
          indicatorClassName="bg-teal"
          aria-label={`Setup progress: step ${step + 1} of ${STEP_TITLES.length}`}
        />
        <p className="text-xs font-semibold text-muted-foreground">{STEP_TITLES[step]}</p>
      </div>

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

      {/* Step 1 — Basics */}
      {step === 0 && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              value={form.name}
              onChange={(e) => setField("name", e.target.value)}
              placeholder="e.g. Ananya"
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="age">Age</Label>
              <Input
                id="age"
                type="number"
                inputMode="numeric"
                min={14}
                max={80}
                value={form.age}
                onChange={(e) => setField("age", e.target.value)}
                placeholder="25"
                aria-invalid={!!errors.age}
              />
              {errors.age && <p className="text-xs text-destructive">{errors.age}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="gender">Gender</Label>
              <Select value={form.gender} onValueChange={(v) => setField("gender", v)}>
                <SelectTrigger className="w-full" aria-invalid={!!errors.gender}>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {GENDERS.map((g) => (
                    <SelectItem key={g} value={g}>
                      {LABELS.gender[g]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.gender && <p className="text-xs text-destructive">{errors.gender}</p>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="height">Height (cm)</Label>
              <Input
                id="height"
                type="number"
                inputMode="decimal"
                min={100}
                max={250}
                value={form.height_cm}
                onChange={(e) => setField("height_cm", e.target.value)}
                placeholder="165"
                aria-invalid={!!errors.height_cm}
              />
              {errors.height_cm && <p className="text-xs text-destructive">{errors.height_cm}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="weight">Weight (kg)</Label>
              <Input
                id="weight"
                type="number"
                inputMode="decimal"
                min={25}
                max={300}
                value={form.weight_kg}
                onChange={(e) => setField("weight_kg", e.target.value)}
                placeholder="60"
                aria-invalid={!!errors.weight_kg}
              />
              {errors.weight_kg && <p className="text-xs text-destructive">{errors.weight_kg}</p>}
            </div>
          </div>
        </div>
      )}

      {/* Step 2 — Goal */}
      {step === 1 && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label>What would you like to achieve?</Label>
            {goalSelect}
            {errors.goal && <p className="text-xs text-destructive">{errors.goal}</p>}
            {goalForced === "under_18" && (
              <p className="text-xs text-muted-foreground">
                Under-18 safety rule: NutrifyMe only supports the Maintain goal until you turn 18.
              </p>
            )}
            {goalForced === "low_bmi" && (
              <p className="text-xs text-muted-foreground">
                Your BMI is {bmi?.toFixed(1)} — below the healthy range, so weight loss is off the table.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="target_weight">
              Target weight (kg) <span className="font-normal text-muted-foreground">— optional</span>
            </Label>
            <Input
              id="target_weight"
              type="number"
              inputMode="decimal"
              min={25}
              max={300}
              value={form.target_weight_kg}
              onChange={(e) => setField("target_weight_kg", e.target.value)}
              placeholder="Leave blank if not sure"
              aria-invalid={!!errors.target_weight_kg}
            />
            {errors.target_weight_kg && (
              <p className="text-xs text-destructive">{errors.target_weight_kg}</p>
            )}
          </div>
        </div>
      )}

      {/* Step 3 — Lifestyle */}
      {step === 2 && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label>How active is your day?</Label>
            <Select
              value={form.activity_level}
              onValueChange={(v) => setField("activity_level", v)}
            >
              <SelectTrigger className="w-full" aria-invalid={!!errors.activity_level}>
                <SelectValue placeholder="Choose your activity level" />
              </SelectTrigger>
              <SelectContent>
                {ACTIVITY_LEVELS.map((a) => (
                  <SelectItem key={a} value={a}>
                    {LABELS.activity_level[a]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.activity_level && (
              <p className="text-xs text-destructive">{errors.activity_level}</p>
            )}
            <p className="text-xs text-muted-foreground">
              This is used only to estimate your daily calories — no workouts are tracked.
            </p>
          </div>
        </div>
      )}

      {/* Step 4 — Food habits */}
      {step === 3 && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Diet type</Label>
              <Select value={form.diet_type} onValueChange={(v) => setField("diet_type", v)}>
                <SelectTrigger className="w-full" aria-invalid={!!errors.diet_type}>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {DIET_TYPES.map((d) => (
                    <SelectItem key={d} value={d}>
                      {LABELS.diet_type[d]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.diet_type && <p className="text-xs text-destructive">{errors.diet_type}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Meals per day</Label>
              <Select
                value={form.meals_per_day}
                onValueChange={(v) => setField("meals_per_day", v)}
              >
                <SelectTrigger className="w-full" aria-invalid={!!errors.meals_per_day}>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {["3", "4", "5"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m} meals
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.meals_per_day && (
                <p className="text-xs text-destructive">{errors.meals_per_day}</p>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Your region</Label>
            <Select value={form.region} onValueChange={(v) => setField("region", v)}>
              <SelectTrigger className="w-full" aria-invalid={!!errors.region}>
                <SelectValue placeholder="Choose the food you eat most" />
              </SelectTrigger>
              <SelectContent>
                {REGIONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {LABELS.region[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.region && <p className="text-xs text-destructive">{errors.region}</p>}
          </div>
          <TagInput
            label="Allergies"
            hint="we will never include these"
            values={form.allergies}
            onChange={(v) => setField("allergies", v)}
            placeholder="Type an allergy and press Enter"
            suggestions={COMMON_ALLERGENS}
          />
          <TagInput
            label="Foods you dislike"
            values={form.disliked_foods}
            onChange={(v) => setField("disliked_foods", v)}
            placeholder="e.g. karela, bitter gourd"
          />
          <div className="flex flex-col gap-1.5">
            <Label>Grocery budget</Label>
            <Select value={form.budget} onValueChange={(v) => setField("budget", v)}>
              <SelectTrigger className="w-full" aria-invalid={!!errors.budget}>
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                {BUDGETS.map((b) => (
                  <SelectItem key={b} value={b}>
                    {LABELS.budget[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.budget && <p className="text-xs text-destructive">{errors.budget}</p>}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t-2 border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          onClick={handleBack}
          disabled={step === 0 || submitting}
        >
          Back
        </Button>
        <Button type="button" onClick={handleNext} disabled={submitting}>
          {submitting
            ? "Saving…"
            : step === STEP_TITLES.length - 1
              ? "Save & see my targets"
              : "Next"}
        </Button>
      </div>
      </div>
    </div>
  );
}
