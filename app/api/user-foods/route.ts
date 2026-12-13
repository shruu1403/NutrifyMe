import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AiError, generateJSON } from "@/lib/ai/provider";
import { foodEstimateSchema } from "@/lib/ai/schemas";
import { buildEstimatePrompt } from "@/lib/ai/prompts";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import { round1 } from "@/lib/nutrition/totals";

/**
 * POST /api/user-foods — save a dish to the user's personal food list
 * (PRD 5.6 personal-foods flow). Two modes:
 * - { name, nutrients } — the confirm screen saves an AI-detected unknown
 *   dish with the estimate the analysis already produced (no extra AI call);
 * - { name } alone — the add-item flow names a new food and the AI estimates
 *   per-serving nutrients here (rate-limited like the other AI endpoints).
 * Personal foods are matched FIRST in future analyses, so the user never has
 * to resolve the same unknown dish twice. Nutrients are stored once, with the
 * user's explicit consent; every LOG still recomputes from the stored row.
 */

const MISSING_TABLE_ERROR =
  "Personal foods aren't set up yet. Run the user_foods migration in the Supabase dashboard and try again.";
const BUSY_MESSAGE = "The AI is busy, please try again in a moment.";

const createBodySchema = z.object({
  name: z.string().trim().min(1, "Give the food a name.").max(120, "Name is too long."),
  serving_unit: z.string().trim().min(1).max(30).optional(),
  aliases: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  nutrients: z
    .object({
      calories: z.number().min(0).max(3000),
      protein_g: z.number().min(0).max(500),
      carbs_g: z.number().min(0).max(500),
      fat_g: z.number().min(0).max(300),
      fibre_g: z.number().min(0).max(200),
    })
    .optional(),
});

function isMissingTable(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST205" || /could not find the table/i.test(error.message ?? "");
}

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

  const parsed = createBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "Please check the food details." },
      { status: 400 }
    );
  }
  const name = parsed.data.name.replace(/\s+/g, " ");

  // No double bookkeeping: if the shared foods table already knows this dish,
  // the user should match it instead of shadowing it.
  const { data: globalHit } = await supabase
    .from("foods")
    .select("id, name")
    .ilike("name", name)
    .limit(1);
  if (globalHit && globalHit.length > 0) {
    return NextResponse.json(
      {
        data: null,
        error: `"${name}" is already in our food list — search for it and pick it directly.`,
      },
      { status: 400 }
    );
  }

  let nutrients = parsed.data.nutrients;
  if (!nutrients) {
    // Manual add of an unknown dish: the AI estimates one serving here.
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
    try {
      const estimate = await generateJSON(buildEstimatePrompt(name), foodEstimateSchema, {
        temperature: 0.2,
      });
      nutrients = {
        calories: estimate.calories,
        protein_g: estimate.protein_g,
        carbs_g: estimate.carbs_g,
        fat_g: estimate.fat_g,
        fibre_g: estimate.fibre_g,
      };
    } catch (error) {
      if (!(error instanceof AiError)) {
        console.error("Food estimate failed:", error instanceof Error ? error.message : error);
      }
      return NextResponse.json({ data: null, error: BUSY_MESSAGE }, { status: 503 });
    }
  }

  const row = {
    user_id: user.id,
    name,
    aliases: parsed.data.aliases ?? [],
    serving_unit: parsed.data.serving_unit ?? "serving",
    // Same per-ONE-serving convention as public.foods.
    calories: Math.round(Math.max(0, nutrients.calories)),
    protein_g: round1(Math.max(0, nutrients.protein_g)),
    carbs_g: round1(Math.max(0, nutrients.carbs_g)),
    fat_g: round1(Math.max(0, nutrients.fat_g)),
    fibre_g: round1(Math.max(0, nutrients.fibre_g)),
    serving_grams: null,
  };

  // Case-insensitive replace so "fruit salad" and "Fruit Salad" are one entry.
  const { data: existing, error: findError } = await supabase
    .from("user_foods")
    .select("id")
    .ilike("name", name)
    .limit(1);
  if (findError) {
    if (isMissingTable(findError)) {
      return NextResponse.json({ data: null, error: MISSING_TABLE_ERROR }, { status: 500 });
    }
    console.error("Failed to look up user food:", findError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't save that food. Please try again." },
      { status: 500 }
    );
  }

  const query = supabase.from("user_foods");
  const { data: saved, error: saveError } = existing && existing.length > 0
    ? await query.update(row).eq("id", existing[0].id).select().single()
    : await query.insert(row).select().single();
  if (saveError || !saved) {
    console.error("Failed to save user food:", saveError?.message ?? "no row");
    return NextResponse.json(
      { data: null, error: "We couldn't save that food. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    data: {
      id: saved.id,
      name: saved.name,
      serving_unit: saved.serving_unit,
      serving_grams: saved.serving_grams,
      calories: saved.calories,
      protein_g: saved.protein_g,
      carbs_g: saved.carbs_g,
      fat_g: saved.fat_g,
      fibre_g: saved.fibre_g,
    },
    error: null,
  });
}
