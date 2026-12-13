import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MEAL_PHOTOS_BUCKET } from "@/lib/supabase/storage";
import { AiError, generateJSON } from "@/lib/ai/provider";
import { detectedItemsSchema } from "@/lib/ai/schemas";
import { buildPlatePrompt } from "@/lib/ai/prompts";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { LOG_FOODS_SELECT, USER_FOODS_SELECT, loadUserFoods } from "@/lib/foods";
import { resolveDetectedItems, toResolvedResponse, type MatchFood } from "@/lib/nutrition/match";

/**
 * POST /api/log/analyze — photo to detected items (PRD 5.6 / 10.2). The image
 * is downloaded from the private meal-photos bucket server-side (the path must
 * belong to the caller), sent to the vision model which returns names and
 * household-unit portions ONLY, then every item is matched to the foods table
 * and nutrients are computed in code. Never sends user identity with the
 * image, never logs the image or prompt.
 */

const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // PRD 5.6: reject files over 5 MB
const PHOTO_EXTENSION = /\.(jpe?g|png|webp|heic|heif)$/i;

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

const BUSY_MESSAGE = "The AI is busy, please try again in a moment.";

const analyzeBodySchema = z.object({
  photo_path: z.string().trim().min(5).max(200),
});

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { data: null, error: "That request didn't look right. Please try again." },
      { status: 400 }
    );
  }

  const parsed = analyzeBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: "Please send the photo path from your upload." },
      { status: 400 }
    );
  }

  const photoPath = parsed.data.photo_path;
  // The photo must live under the caller's own prefix in the private bucket.
  if (
    !photoPath.startsWith(`${user.id}/`) ||
    photoPath.includes("..") ||
    !PHOTO_EXTENSION.test(photoPath)
  ) {
    return NextResponse.json(
      { data: null, error: "That photo couldn't be used. Please retake it and try again." },
      { status: 400 }
    );
  }

  // Rate limit AI calls (PRD 8): 20 per user per hour, checked before any work.
  const rateLimit = checkAiRateLimit(user.id);
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return NextResponse.json(
      {
        data: null,
        error: `You've used a lot of AI checks in the last hour. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      { status: 429 }
    );
  }

  const { data: blob, error: downloadError } = await supabase.storage
    .from(MEAL_PHOTOS_BUCKET)
    .download(photoPath);
  if (downloadError || !blob) {
    return NextResponse.json(
      { data: null, error: "We couldn't find that photo. Please upload it again." },
      { status: 404 }
    );
  }

  const extension = photoPath.split(".").pop()?.toLowerCase() ?? "";
  const mimeType =
    blob.type && blob.type.startsWith("image/") ? blob.type : MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    return NextResponse.json(
      { data: null, error: "That file isn't a photo we can read. Please upload a JPG or PNG." },
      { status: 400 }
    );
  }
  if (blob.size > MAX_PHOTO_BYTES) {
    return NextResponse.json(
      { data: null, error: "That photo is larger than 5 MB. Please retake it." },
      { status: 413 }
    );
  }

  let detected;
  try {
    const base64 = Buffer.from(await blob.arrayBuffer()).toString("base64");
    detected = await generateJSON(buildPlatePrompt(), detectedItemsSchema, {
      temperature: 0.2,
      image: { data: base64, mimeType },
    });
  } catch (error) {
    if (!(error instanceof AiError)) {
      console.error("Plate analysis failed:", error instanceof Error ? error.message : error);
    }
    return NextResponse.json({ data: null, error: BUSY_MESSAGE }, { status: 503 });
  }

  // Match each item to the foods table and compute nutrients in code (PRD 5.6).
  // The user's personal foods come first so a dish they saved wins over an
  // approximate global row; one bad user_foods row can't break the request.
  const [foodsResult, userFoods] = await Promise.all([
    supabase.from("foods").select(LOG_FOODS_SELECT),
    loadUserFoods<MatchFood>(supabase, user.id, `${USER_FOODS_SELECT}, aliases`),
  ]);
  const { data: foodRows, error: foodsError } = foodsResult;
  if (foodsError) {
    console.error("Failed to load foods for matching:", foodsError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load the food list. Please try again." },
      { status: 500 }
    );
  }
  const foods = [...userFoods, ...((foodRows ?? []) as unknown as MatchFood[])];
  const resolved = resolveDetectedItems(
    detected.items.filter((item) => item.name.trim().length > 0),
    foods
  );

  // Short-lived signed URL so the confirm screen can show the private photo.
  const { data: signed } = await supabase.storage
    .from(MEAL_PHOTOS_BUCKET)
    .createSignedUrl(photoPath, 60 * 60);

  return NextResponse.json({
    data: {
      photo_path: photoPath,
      photo_url: signed?.signedUrl ?? null,
      notes: detected.notes ?? "",
      items: resolved.map(toResolvedResponse),
      ...(resolved.length === 0
        ? {
            message:
              "We couldn't spot any food in this photo. Please retake it with the whole plate in frame and good light, or type what you ate instead.",
          }
        : {}),
    },
    error: null,
  });
}
