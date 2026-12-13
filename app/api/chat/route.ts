import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { streamText, generateJSON, AiError } from "@/lib/ai/provider";
import { checkAiRateLimit } from "@/lib/ai/rate-limit";
import {
  buildChatSystemPrompt,
  findMentionedFoods,
  type ChatProfileSummary,
} from "@/lib/ai/chat-context";
import { coachLogSchema } from "@/lib/ai/schemas";
import { buildCoachLogPrompt } from "@/lib/ai/prompts";
import {
  buildLogConfirmation,
  fallbackSlotByHour,
  looksLikeLogRequest,
} from "@/lib/ai/log-intent";
import { loadFoodsForDiet, LOG_FOODS_SELECT, USER_FOODS_SELECT, loadUserFoods } from "@/lib/foods";
import { resolveDetectedItems, type MatchFood } from "@/lib/nutrition/match";
import { sumNutrients, type PlanItemNutrients } from "@/lib/nutrition/totals";
import { addDays, toISODate } from "@/lib/dates";

/**
 * /api/chat — the AI nutrition coach (PRD 5.8). POST streams a reply with the
 * profile, logs and matched food facts injected server-side; messages persist
 * in chat_messages. GET returns history, DELETE clears it. Nutrition-only and
 * never medical advice; no name/email ever reaches the model (PRD 9/12).
 */

const messageSchema = z.object({
  message: z.string().trim().min(1, "Please type a question first.").max(1000),
});

interface ProfileRow {
  diet_type: string;
  region: string;
  goal: string;
  meals_per_day: number;
  budget: string;
  allergies: string[] | null;
  disliked_foods: string[] | null;
  confirmed_conditions: string[] | null;
  target_calories: number | null;
  target_protein_g: number | null;
  target_carbs_g: number | null;
  target_fat_g: number | null;
  target_fibre_g: number | null;
}

interface LogRow {
  log_date: string;
  items: PlanItemNutrients[] | null;
}

interface ChatMessageRow {
  role: string;
  content: string;
}

/**
 * Stream an async generator of text as the coach reply, persisting the full
 * assistant text once the stream completes (best effort). Used for both the
 * AI chat reply and the canned log confirmation.
 */
function chatStream(
  generator: AsyncGenerator<string>,
  persist: (text: string) => Promise<void>
): Response {
  let assistantText = "";
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await generator.next();
        if (done) {
          // A stream that ends with no text at all would leave an empty
          // bubble — show a retry hint instead (not persisted to history).
          if (!assistantText.trim()) {
            controller.enqueue(
              encoder.encode("The coach couldn't finish that answer. Please try again.")
            );
          }
          if (assistantText.trim()) await persist(assistantText);
          controller.close();
          return;
        }
        assistantText += value;
        controller.enqueue(encoder.encode(value));
      } catch (error) {
        console.error("Chat stream failed:", error instanceof Error ? error.message : error);
        // Known AI failures keep their friendly message (quota, busy);
        // anything else gets the generic lost-connection line. Either way the
        // bubble never collapses silently, and partial text is kept.
        const line =
          error instanceof AiError
            ? error.message
            : "The coach lost the connection mid-answer. Please try again.";
        if (!assistantText.trim()) {
          controller.enqueue(encoder.encode(line));
        }
        if (assistantText.trim()) await persist(assistantText);
        controller.close();
      }
    },
    async cancel() {
      if (assistantText.trim()) await persist(assistantText);
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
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
  const parsed = messageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { data: null, error: parsed.error.issues[0]?.message ?? "That message didn't look right." },
      { status: 400 }
    );
  }
  const userMessage = parsed.data.message;

  // Rate limit AI calls (PRD 8), shared with the other AI routes.
  const rateLimit = checkAiRateLimit(user.id);
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return NextResponse.json(
      {
        data: null,
        error: `You've sent a lot of messages in the last hour. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      { status: 429 }
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "diet_type, region, goal, meals_per_day, budget, allergies, disliked_foods, confirmed_conditions, target_calories, target_protein_g, target_carbs_g, target_fat_g, target_fibre_g"
    )
    .eq("id", user.id)
    .maybeSingle();
  const p = profile as ProfileRow | null;
  if (!p || !p.target_calories) {
    return NextResponse.json(
      { data: null, error: "Please finish onboarding first." },
      { status: 400 }
    );
  }

  const today = toISODate(new Date());
  const weekAgo = addDays(today, -6);
  const [{ data: todayLogs }, { data: weekLogs }, { data: history }, foodsResult, userFoods] =
    await Promise.all([
      supabase
        .from("food_logs")
        .select("log_date, items, total_calories, total_protein_g, total_carbs_g, total_fat_g")
        .eq("user_id", user.id)
        .eq("log_date", today),
      supabase
        .from("food_logs")
        .select("log_date, items, total_calories, total_protein_g, total_carbs_g, total_fat_g")
        .eq("user_id", user.id)
        .gte("log_date", weekAgo)
        .lte("log_date", today),
      supabase
        .from("chat_messages")
        .select("role, content")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(10),
      loadFoodsForDiet<MatchFood>(supabase, p.diet_type, LOG_FOODS_SELECT),
      loadUserFoods<MatchFood>(supabase, user.id, `${USER_FOODS_SELECT}, aliases`),
    ]);
  if (foodsResult.error) {
    console.error("Failed to load foods for the coach:", foodsResult.error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load your coach right now. Please try again." },
      { status: 500 }
    );
  }
  const foods: MatchFood[] = [...userFoods, ...foodsResult.data];

  const totalsFrom = (rows: LogRow[]) => {
    const items = rows.flatMap((row) => row.items ?? []);
    const totals = sumNutrients(items);
    return totals;
  };
  const todayTotals = totalsFrom((todayLogs ?? []) as unknown as LogRow[]);

  // 7-day summary: one line per logged day (kcal + protein).
  const byDate = new Map<string, LogRow[]>();
  for (const log of (weekLogs ?? []) as unknown as LogRow[]) {
    const list = byDate.get(log.log_date) ?? [];
    list.push(log);
    byDate.set(log.log_date, list);
  }
  const weekSummary = [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, rows]) => {
      const totals = totalsFrom(rows);
      return `${date}: ${totals.calories} kcal, ${totals.protein_g} g protein`;
    });

  const context: ChatProfileSummary = {
    dietType: p.diet_type,
    region: p.region,
    goal: p.goal,
    mealsPerDay: p.meals_per_day,
    budget: p.budget,
    allergies: p.allergies ?? [],
    dislikedFoods: p.disliked_foods ?? [],
    conditions: p.confirmed_conditions ?? [],
    targets: {
      calories: p.target_calories,
      protein_g: p.target_protein_g ?? 0,
      carbs_g: p.target_carbs_g ?? 0,
      fat_g: p.target_fat_g ?? 0,
      fibre_g: p.target_fibre_g ?? 0,
    },
    todayTotals,
    weekSummary,
  };

  // Grounding (PRD 5.8): foods the user mentioned get real table numbers.
  const foodFacts = findMentionedFoods(userMessage, foods);
  const system = buildChatSystemPrompt(context, foodFacts);

  // Chat-logging (PRD 5.8): a clearly log-flavoured message goes through the
  // text-parse pipeline (intent + parse in one AI call), matching and nutrient
  // computation in code, then a canned confirmation — the chat model itself
  // never invents logged numbers.
  if (looksLikeLogRequest(userMessage)) {
    const recentChat = ((history ?? []) as unknown as ChatMessageRow[])
      .slice(0, 4)
      .reverse()
      .map((row) => `${row.role === "assistant" ? "Coach" : "User"}: ${row.content}`)
      .join("\n");
    let coachLog;
    try {
      coachLog = await generateJSON(buildCoachLogPrompt(userMessage, recentChat), coachLogSchema, {
        temperature: 0.2,
      });
    } catch (error) {
      // AI busy/quota: the chat reply below still answers conversationally.
      if (!(error instanceof AiError)) {
        console.error("Coach log intent failed:", error instanceof Error ? error.message : error);
      }
    }

    if (coachLog?.wants_log) {
      const resolved = resolveDetectedItems(
        coachLog.items.filter((item) => item.name.trim().length > 0),
        foods
      );
      const matched = resolved.filter((item) => item.matched && item.nutrients && item.food);
      const unmatched = resolved
        .filter((item) => !item.matched)
        .map((item) => item.detected_name);

      let reply: string;
      let logItems: (PlanItemNutrients & { confidence: number; matched: boolean })[] = [];
      if (matched.length > 0) {
        logItems = matched.map((item) => ({
          ...item.nutrients!,
          confidence: item.confidence,
          matched: true,
        }));
        const totals = sumNutrients(logItems);
        const slot = coachLog.slot ?? fallbackSlotByHour(new Date().getHours());
        const after: typeof todayTotals = {
          calories: todayTotals.calories + totals.calories,
          protein_g: todayTotals.protein_g + totals.protein_g,
          carbs_g: todayTotals.carbs_g + totals.carbs_g,
          fat_g: todayTotals.fat_g + totals.fat_g,
          fibre_g: todayTotals.fibre_g + totals.fibre_g,
        };
        reply = buildLogConfirmation({
          slot,
          items: logItems.map((item) => ({ name: item.name, quantity: item.quantity, unit: item.unit })),
          totals,
          unmatched,
          todayTotals: after,
          targets: context.targets,
        });

        const { error: logError } = await supabase.from("food_logs").insert({
          user_id: user.id,
          log_date: today,
          slot,
          source: "text",
          items: logItems,
          total_calories: totals.calories,
          total_protein_g: totals.protein_g,
          total_carbs_g: totals.carbs_g,
          total_fat_g: totals.fat_g,
          total_fibre_g: totals.fibre_g,
        });
        if (logError) {
          console.error("Failed to save the coach-logged meal:", logError.message);
          return NextResponse.json(
            { data: null, error: "We couldn't log that meal. Please try again." },
            { status: 500 }
          );
        }
        // Same rule as /api/log: logging a slot marks its planned meal eaten.
        const { error: planUpdateError } = await supabase
          .from("plan_meals")
          .update({ status: "eaten" })
          .eq("user_id", user.id)
          .eq("plan_date", today)
          .eq("slot", slot)
          .eq("status", "planned");
        if (planUpdateError) {
          console.error("Failed to mark planned meal eaten:", planUpdateError.message);
        }
      } else {
        // Wanted to log, but nothing matched: never guess numbers.
        const missing = unmatched.length > 0 ? unmatched.join(", ") : "that meal";
        reply =
          `I couldn't match ${missing} to the food list, so I didn't log it with guessed numbers.\n` +
          "Add it on the Home page from the food search, or tell me the items one by one (e.g. \"2 roti and 1 katori dal\") and I'll log those.";
      }

      // History stays complete: the user message and the coach's reply both
      // persist before the canned reply streams.
      const { error: insertError } = await supabase
        .from("chat_messages")
        .insert({ user_id: user.id, role: "user", content: userMessage });
      if (insertError) {
        console.error("Failed to save the chat message:", insertError.message);
        return NextResponse.json(
          { data: null, error: "We couldn't save your message. Please try again." },
          { status: 500 }
        );
      }
      const { error: replyError } = await supabase
        .from("chat_messages")
        .insert({ user_id: user.id, role: "assistant", content: reply });
      if (replyError) {
        console.error("Failed to save the coach reply:", replyError.message);
      }
      return chatStream(
        (async function* () {
          yield reply;
        })(),
        async () => {}
      );
    }
  }

  // Persist the user's message before streaming; the assistant's reply is
  // saved once the stream completes (best effort).
  const { error: insertError } = await supabase
    .from("chat_messages")
    .insert({ user_id: user.id, role: "user", content: userMessage });
  if (insertError) {
    console.error("Failed to save the chat message:", insertError.message);
    return NextResponse.json(
      { data: null, error: "We couldn't save your message. Please try again." },
      { status: 500 }
    );
  }

  const past = ((history ?? []) as unknown as ChatMessageRow[])
    .reverse()
    .filter((row) => row.role === "user" || row.role === "assistant")
    .map((row) => ({
      role: row.role === "assistant" ? ("model" as const) : ("user" as const),
      content: row.content,
    }));

  const persist = async (text: string) => {
    if (!text.trim()) return;
    const { error } = await supabase
      .from("chat_messages")
      .insert({ user_id: user.id, role: "assistant", content: text });
    if (error) {
      console.error("Failed to save the coach reply:", error.message);
    }
  };
  try {
    const stream = await streamText([...past, { role: "user", content: userMessage }], system);
    return chatStream(stream, persist);
  } catch (error) {
    // Unusable stream (all models busy / quota): friendly 503 with retry.
    console.error("Chat failed:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      {
        data: null,
        error:
          error instanceof Error && error.message
            ? error.message
            : "The AI service is busy right now. Please try again in a moment.",
      },
      { status: 503 }
    );
  }
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }
  const { data, error } = await supabase
    .from("chat_messages")
    .select("id, role, content, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) {
    console.error("Failed to load chat history:", error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't load your chat. Please try again." },
      { status: 500 }
    );
  }
  return NextResponse.json({ data: { messages: data ?? [] }, error: null });
}

export async function DELETE() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ data: null, error: "Please log in first." }, { status: 401 });
  }
  const { error } = await supabase.from("chat_messages").delete().eq("user_id", user.id);
  if (error) {
    console.error("Failed to clear the chat:", error.message);
    return NextResponse.json(
      { data: null, error: "We couldn't clear your chat. Please try again." },
      { status: 500 }
    );
  }
  return NextResponse.json({ data: { cleared: true }, error: null });
}
