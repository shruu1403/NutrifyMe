"use client";

import { useRef, useState } from "react";
import { CameraIcon, Loader2Icon, PenLineIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { MEAL_PHOTOS_BUCKET } from "@/lib/supabase/storage";
import { compressImage } from "@/components/log/compress";
import {
  ConfirmScreen,
  SavedScreen,
  type ConfirmFood,
  type ConfirmItem,
  type ConfirmSource,
  type SavedResult,
} from "@/components/log/confirm-screen";
import { TodaysLogs } from "@/components/log/todays-logs";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * The /log workspace (PRD 5.6): Snap | Type tabs feeding one confirm screen,
 * plus "Today's logs" below. The photo is compressed in the browser, uploaded
 * by the user's own Supabase session to the private meal-photos bucket, and
 * only analysed server-side. AI guesses are NEVER auto-saved.
 */

type Busy = "compressing" | "uploading" | "analyzing" | "parsing" | null;

interface AnalyzedItem {
  detected_name: string;
  confidence: number;
  matched: boolean;
  food: ConfirmFood | null;
  quantity: number;
  unit: string;
  unit_warning: string | null;
  estimate: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fibre_g: number;
  } | null;
}

interface AnalyzeData {
  photo_path?: string;
  photo_url?: string | null;
  notes?: string;
  items: AnalyzedItem[];
  message?: string;
  slot?: ConfirmSource["slotHint"];
}

function toConfirmItems(items: AnalyzedItem[]): ConfirmItem[] {
  return items.map((item) => ({
    key: crypto.randomUUID(),
    food: item.food,
    quantity: item.quantity,
    unit: item.unit,
    confidence: item.confidence,
    detectedName: item.detected_name,
    unitWarning: item.unit_warning,
    estimate: item.estimate ?? null,
  }));
}

const BUSY_ERROR = "The AI is busy, please try again in a moment.";

export function LogWorkspace({
  userId,
  initialTab,
}: {
  userId: string;
  initialTab: "snap" | "text";
}) {
  const [tab, setTab] = useState<"snap" | "text">(initialTab);
  const [busy, setBusy] = useState<Busy>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isBusyError, setIsBusyError] = useState(false);
  const [noFoodMessage, setNoFoodMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadedPath, setUploadedPath] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmSource | null>(null);
  const [saved, setSaved] = useState<SavedResult | null>(null);
  const [textValue, setTextValue] = useState("");
  const [logsKey, setLogsKey] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const supabase = createClient();

  function resetCapture() {
    setCaptureError(null);
    setIsBusyError(false);
    setNoFoodMessage(null);
    setPreviewUrl(null);
    setUploadedPath(null);
  }

  function fail(message: string, busy = false) {
    setCaptureError(message);
    setIsBusyError(busy);
    setBusy(null);
  }

  /** Call /api/log/analyze for an already-uploaded photo path. */
  async function analyzePath(path: string) {
    setBusy("analyzing");
    try {
      const response = await fetch("/api/log/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photo_path: path }),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: AnalyzeData; error?: string | null }
        | null;
      if (response.status === 503 || response.status === 429) {
        fail(json?.error ?? BUSY_ERROR, true);
        return;
      }
      if (!response.ok || !json || json.error || !json.data) {
        fail(json?.error ?? "We couldn't read your photo. Please try again.");
        return;
      }
      setBusy(null);
      if (json.data.items.length === 0) {
        setNoFoodMessage(
          json.data.message ??
            "We couldn't spot any food in this photo. Try retaking it, or type what you ate instead."
        );
        return;
      }
      setConfirm({
        source: "photo",
        photoPath: json.data.photo_path ?? path,
        photoUrl: json.data.photo_url ?? null,
        items: toConfirmItems(json.data.items),
        notes: json.data.notes ?? "",
        slotHint: null,
      });
    } catch {
      fail("You seem to be offline. Please check your connection and try again.");
    }
  }

  async function handlePhotoPicked(file: File) {
    resetCapture();
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      fail("You're offline. Please reconnect and try again.");
      return;
    }
    try {
      setBusy("compressing");
      const blob = await compressImage(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));

      setBusy("uploading");
      const path = `${userId}/${crypto.randomUUID()}.jpg`;
      const { error } = await supabase.storage
        .from(MEAL_PHOTOS_BUCKET)
        .upload(path, blob, { contentType: "image/jpeg" });
      if (error) {
        fail("We couldn't upload your photo. Please check your connection and try again.");
        return;
      }
      setUploadedPath(path);
      await analyzePath(path);
    } catch (caught) {
      fail(
        caught instanceof Error
          ? caught.message
          : "We couldn't read that photo. Please try another one."
      );
    }
  }

  async function parseText() {
    resetCapture();
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      fail("You're offline. Please reconnect and try again.");
      return;
    }
    if (textValue.trim().length < 2) {
      fail("Please type what you ate first, e.g. \"2 rotis, dal, bowl of curd\".");
      return;
    }
    setBusy("parsing");
    try {
      const response = await fetch("/api/log/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: textValue }),
      });
      const json = (await response.json().catch(() => null)) as
        | { data?: AnalyzeData; error?: string | null }
        | null;
      if (response.status === 503 || response.status === 429) {
        fail(json?.error ?? BUSY_ERROR, true);
        return;
      }
      if (!response.ok || !json || json.error || !json.data) {
        fail(json?.error ?? "We couldn't read that. Please try again.");
        return;
      }
      setBusy(null);
      if (json.data.items.length === 0) {
        setNoFoodMessage(
          json.data.message ??
            "We couldn't find any food in that note. Try listing the items, e.g. \"2 rotis, dal, a bowl of curd\"."
        );
        return;
      }
      setConfirm({
        source: "text",
        photoPath: null,
        photoUrl: null,
        items: toConfirmItems(json.data.items),
        notes: json.data.notes ?? "",
        slotHint: json.data.slot ?? null,
      });
    } catch {
      fail("You seem to be offline. Please check your connection and try again.");
    }
  }

  function handleSaved(result: SavedResult) {
    setSaved(result);
    setConfirm(null);
    resetCapture();
    setTextValue("");
    setLogsKey((key) => key + 1);
    toast.success("Meal logged — nice work!");
  }

  function backToCapture() {
    setConfirm(null);
    resetCapture();
  }

  const busyLabel: Record<Exclude<Busy, null>, string> = {
    compressing: "Getting your photo ready…",
    uploading: "Uploading…",
    analyzing: "Reading your plate…",
    parsing: "Reading your note…",
  };

  if (confirm) {
    return <ConfirmScreen data={confirm} onSaved={handleSaved} onCancel={backToCapture} />;
  }

  if (saved) {
    return (
      <div className="flex flex-col gap-6">
        <SavedScreen result={saved} onLogAnother={() => setSaved(null)} />
        <TodaysLogs refreshKey={logsKey} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Tabs value={tab} onValueChange={(value) => setTab(value as "snap" | "text")}>
        <TabsList className="w-full">
          <TabsTrigger value="snap" className="flex-1">
            <CameraIcon data-icon="inline-start" aria-hidden="true" />
            Snap
          </TabsTrigger>
          <TabsTrigger value="text" className="flex-1">
            <PenLineIcon data-icon="inline-start" aria-hidden="true" />
            Type
          </TabsTrigger>
        </TabsList>

        <TabsContent value="snap" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Snap your plate</CardTitle>
              <CardDescription>
                Take a photo of your meal from above with everything in frame. We&apos;ll
                suggest the items — you confirm before anything is saved.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = ""; // allow re-picking the same file
                  if (file) void handlePhotoPicked(file);
                }}
              />
              {!previewUrl && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy !== null}
                  className="group flex min-h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-foreground/25 bg-secondary/15 p-6 text-center transition-colors hover:border-primary/60 hover:bg-secondary/25 disabled:opacity-60"
                >
                  <span
                    className="grid size-14 place-items-center rounded-2xl border-2 border-foreground/20 bg-card text-3xl shadow-[2px_2px_0_0_var(--foreground)] transition-transform group-hover:-rotate-3"
                    aria-hidden="true"
                  >
                    📷
                  </span>
                  <span className="font-heading text-lg font-extrabold text-foreground">
                    Snap your plate
                  </span>
                  <span className="max-w-xs text-xs font-medium text-muted-foreground">
                    Tap to open your camera or choose a photo — top-down, everything in frame.
                  </span>
                </button>
              )}
              {previewUrl && (
                <img
                  src={previewUrl}
                  alt="Preview of the photo you picked"
                  className="max-h-64 w-full rounded-2xl border-2 border-foreground/20 object-cover"
                />
              )}
              {busy && (
                <p
                  className="flex items-center gap-2 rounded-xl border-2 border-foreground/15 bg-muted px-3 py-2 text-sm font-medium text-muted-foreground"
                  role="status"
                >
                  <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
                  {busyLabel[busy]}
                </p>
              )}
              {captureError && (
                <p
                  role="alert"
                  className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
                >
                  {captureError}
                </p>
              )}
              {noFoodMessage && (
                <p className="rounded-xl border-2 border-foreground/15 bg-muted px-3 py-2 text-sm text-muted-foreground">
                  {noFoodMessage}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {previewUrl && (
                  <Button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy !== null}
                  >
                    <CameraIcon data-icon="inline-start" aria-hidden="true" />
                    Retake photo
                  </Button>
                )}
                {uploadedPath && (isBusyError || noFoodMessage) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      resetCapture();
                      void analyzePath(uploadedPath);
                    }}
                    disabled={busy !== null}
                  >
                    <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                    Try again
                  </Button>
                )}
                {(isBusyError || noFoodMessage || captureError) && (
                  <Button type="button" variant="ghost" onClick={() => setTab("text")}>
                    <PenLineIcon data-icon="inline-start" aria-hidden="true" />
                    Type instead
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="text" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Type what you ate</CardTitle>
              <CardDescription>
                Write it the way you&apos;d say it — Hinglish works too.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <textarea
                value={textValue}
                onChange={(event) => setTextValue(event.target.value)}
                rows={3}
                placeholder="e.g. 2 rotis, dal, bowl of curd"
                aria-label="What you ate"
                className="w-full rounded-xl border-2 border-input bg-card px-3.5 py-2.5 text-sm font-medium placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {["2 rotis, dal, bowl of curd", "1 plate poha and chai", "do parathe, ek katori dahi"].map(
                  (example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setTextValue(example)}
                      className="min-h-8 rounded-full border-2 border-foreground/20 bg-card px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-secondary/25 hover:text-foreground"
                    >
                      {example}
                    </button>
                  )
                )}
              </div>
              {busy && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2Icon className="size-4 animate-spin" />
                  {busyLabel[busy]}
                </p>
              )}
              {captureError && (
                <p
                  role="alert"
                  className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
                >
                  {captureError}
                </p>
              )}
              {noFoodMessage && (
                <p className="rounded-xl border-2 border-foreground/15 bg-muted px-3 py-2 text-sm text-muted-foreground">
                  {noFoodMessage}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" onClick={() => void parseText()} disabled={busy !== null}>
                  <PenLineIcon data-icon="inline-start" aria-hidden="true" />
                  {busy === "parsing" ? "Reading…" : "Read my meal"}
                </Button>
                {isBusyError && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      resetCapture();
                      void parseText();
                    }}
                    disabled={busy !== null}
                  >
                    <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                    Try again
                  </Button>
                )}
                {tab === "text" && (isBusyError || noFoodMessage || captureError) && (
                  <Button type="button" variant="ghost" onClick={() => setTab("snap")}>
                    <CameraIcon data-icon="inline-start" aria-hidden="true" />
                    Snap instead
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <TodaysLogs refreshKey={logsKey} />
    </div>
  );
}
