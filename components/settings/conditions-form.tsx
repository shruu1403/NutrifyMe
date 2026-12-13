"use client";

import { useState } from "react";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

/**
 * Confirmed-deficiency checklist (PRD 5.10). User-declared only; stored in
 * profiles.confirmed_conditions via PATCH /api/profile. The plan prompt, swap
 * suggestions, report and chatbot prioritise helpful foods from this list —
 * the app never detects deficiencies or suggests supplements.
 */

const CONDITIONS = [
  "Vitamin B12 low",
  "Vitamin D low",
  "Iron/Anaemia",
  "Calcium low",
  "Folate low",
  "Zinc low",
  "Protein low",
] as const;

const OTHER_PREFIX = "Other: ";

function splitInitial(initial: string[]): { checked: string[]; other: string } {
  const checked = initial.filter((entry) => !entry.startsWith(OTHER_PREFIX));
  const other = initial.find((entry) => entry.startsWith(OTHER_PREFIX))?.slice(OTHER_PREFIX.length) ?? "";
  return { checked, other };
}

export function ConditionsForm({ initial }: { initial: string[] }) {
  const { checked: initialChecked, other: initialOther } = splitInitial(initial);
  const [checked, setChecked] = useState<string[]>(initialChecked);
  const [other, setOther] = useState(initialOther);
  const [otherChecked, setOtherChecked] = useState(initialOther.trim().length > 0);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  function toggle(condition: string) {
    setChecked((current) =>
      current.includes(condition)
        ? current.filter((c) => c !== condition)
        : [...current, condition]
    );
    setStatus("idle");
  }

  async function handleSave() {
    setStatus("saving");
    const conditions = [
      ...checked,
      ...(otherChecked && other.trim() ? [`${OTHER_PREFIX}${other.trim()}`] : []),
    ];
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed_conditions: conditions }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string | null } | null;
      if (!response.ok || !json || json.error) {
        throw new Error(json?.error ?? "Failed");
      }
      setStatus("saved");
      toast.success("Conditions saved — your next plan will prioritise them.");
    } catch {
      setStatus("error");
      toast.error("We couldn't save that. Please try again.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-xl border-2 border-mustard/60 bg-mustard/15 px-3 py-2 text-sm font-medium text-navy">
        NutrifyMe never detects deficiencies. Select only what a doctor or lab test has
        confirmed. This changes food suggestions only, and is not treatment.
      </p>

      <fieldset className="flex flex-col gap-2.5">
        <legend className="sr-only">Confirmed conditions</legend>
        {CONDITIONS.map((condition) => (
          <label
            key={condition}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border-2 border-transparent px-2 text-sm font-medium transition-colors hover:border-foreground/10 hover:bg-muted/60"
          >
            <Checkbox
              checked={checked.includes(condition)}
              onCheckedChange={() => toggle(condition)}
              aria-label={condition}
            />
            {condition}
          </label>
        ))}
        <div className="flex items-center gap-2.5">
          <Checkbox
            checked={otherChecked}
            onCheckedChange={(toggled) => {
              setOtherChecked(toggled === true);
              setStatus("idle");
            }}
            aria-label="Other condition"
          />
          <Input
            value={other}
            onChange={(e) => {
              setOther(e.target.value);
              setOtherChecked(e.target.value.trim().length > 0);
              setStatus("idle");
            }}
            placeholder="Other (what did your test show?)"
            className="h-8"
            aria-label="Other confirmed condition"
          />
        </div>
      </fieldset>

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={handleSave} disabled={status === "saving"}>
          {status === "saving" ? "Saving…" : "Save conditions"}
        </Button>
        {status === "saved" && (
          <span
            role="status"
            className="flex items-center gap-1.5 text-sm font-semibold text-foreground"
          >
            <CheckIcon className="size-4 text-teal" aria-hidden="true" />
            Saved — your next plan will prioritise these.
          </span>
        )}
        {status === "error" && (
          <span role="alert" className="text-sm font-semibold text-destructive">
            We couldn&apos;t save that. Please try again.
          </span>
        )}
      </div>
    </div>
  );
}
