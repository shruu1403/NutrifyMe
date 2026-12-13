import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AiError, generateJSON } from "@/lib/ai/provider";
import { parsedTextSchema } from "@/lib/ai/schemas";
import { buildParseTextPrompt } from "@/lib/ai/prompts";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { LOG_FOODS_SELECT, USER_FOODS_SELECT, loadUserFoods } from "@/lib/foods";
import { resolveDetectedItems, toResolvedResponse, type MatchFood } from "@/lib/nutrition/match";

/**
 * POST /api/log/parse-text — a typed note to detected items (PRD 5.6 / 10.3).
 * Same output shape as the photo analysis: the model normalises Hinglish
 * ("do roti, ek katori dal") into names, quantities and units only; nutrients
 * are always computed in code from the foods table. The user's text is meal
 * content only — name and email are never attached.
 */

const BUSY_MESSAGE = "The AI is busy, please try again in a moment.";

const parseTextBodySchema = z.object({
  text: z.string().trim().min(2, "Please type what you ate first.").max(500),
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

  const parsed = parseTextBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "Please type what you ate first." },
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

  let detected;
  try {
    detected = await generateJSON(
      buildParseTextPrompt(parsed.data.text),
      parsedTextSchema,
      { temperature: 0.2 }
    );
  } catch (error) {
    if (!(error instanceof AiError)) {
      console.error("Text parsing failed:", error instanceof Error ? error.message : error);
    }
    return NextResponse.json({ data: null, error: BUSY_MESSAGE }, { status: 503 });
  }

  // Match each item: personal foods first, then the shared foods table —
  // a dish the user already saved must win over an approximate global row.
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

  return NextResponse.json({
    data: {
      notes: detected.notes ?? "",
      slot: detected.slot ?? null,
      items: resolved.map(toResolvedResponse),
      ...(resolved.length === 0
        ? {
            message:
              "We couldn't find any food in that note. Try listing the items, e.g. \"2 rotis, dal, a bowl of curd\".",
          }
        : {}),
    },
    error: null,
  });
}
