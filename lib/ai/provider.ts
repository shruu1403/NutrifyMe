import { GoogleGenAI, ApiError, type Content } from "@google/genai";
import { ZodError, type ZodType } from "zod";

/**
 * The ONLY place that talks to Gemini (PRD 3A / 9). Swapping providers or
 * models is an env-var change, never a call-site change. Callers pass prompts;
 * the user's name and email must never be part of them.
 */

/** Thrown when the provider fails or keeps returning unusable output. */
export class AiError extends Error {}

const MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";
const VISION_MODEL = process.env.GEMINI_VISION_MODEL || MODEL;
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODEL || "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

/** Per-attempt network timeout so a hung call cannot block the whole request. */
const ATTEMPT_TIMEOUT_MS = 20_000;
/** The API rejects manually-set deadlines below 10s, so never start an
 * attempt with less remaining time than that (small buffer for rounding). */
const MIN_ATTEMPT_TIMEOUT_MS = 11_000;
/** Overall budget: retries + fallback give up inside ~45s, never ~2 minutes. */
const CALL_DEADLINE_MS = 45_000;
/** Chat streams produce tokens for much longer than a JSON reply, so a
 * streaming attempt gets a bigger window than the 20s JSON timeout and no
 * mid-window retries (a retried half-stream would duplicate the answer). */
const STREAM_ATTEMPT_TIMEOUT_MS = 60_000;
const STREAM_DEADLINE_MS = 100_000;
/** Short backoff between retries of a 503: ~2s then ~8s (jittered) — an
 * overloaded window usually clears in 10-30s, so the last retry must be able
 * to land after it recovers instead of 5s later inside the same window. */
const RETRY_DELAYS_MS = [2_000, 8_000];

interface ServiceRetryOptions {
  /** Per-attempt timeout override (streaming needs more than 20s). */
  attemptTimeoutMs?: number;
  /** Overall budget override across models. */
  deadlineMs?: number;
  /** Extra 503/504 retries within a model (0 = fail straight over). */
  maxRetries?: number;
}
const SERVICE_BUSY_MESSAGE =
  "The AI service is busy right now. Please try again in a moment.";
const DAILY_QUOTA_MESSAGE =
  "Today's free AI allowance is used up. It resets in a few hours — please try again later, or check your Gemini API plan.";

/**
 * AI_TEST_MODE=1 turns every AI call into a quota-free replay for manual
 * testing. generateJSON seeds itself from the real API on the first call per
 * schema, then replays that cached answer until the dev server restarts, so a
 * dozen "2-3 uses" test runs cost one request instead of one each. streamText
 * always yields a canned reply — it has no schema to key a replay on.
 */
const TEST_MODE = ["1", "true"].includes(
  (process.env.AI_TEST_MODE || "").trim().toLowerCase()
);
const testModeCache = new Map<ZodType, unknown>();

let cachedClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AiError(
      "AI is not configured. Add GEMINI_API_KEY to .env.local and restart the dev server."
    );
  }
  cachedClient ??= new GoogleGenAI({
    apiKey,
    // Cap every attempt and disable the SDK's built-in retry ladder (it can
    // burn minutes on 5xx); we retry explicitly with a much shorter budget.
    httpOptions: {
      timeout: ATTEMPT_TIMEOUT_MS,
      retryOptions: { attempts: 1 },
    },
  });
  return cachedClient;
}

export interface ChatMessage {
  role: "user" | "model";
  content: string;
}

export interface GenerateJsonOptions {
  temperature?: number;
  systemInstruction?: string;
  /** Inline image for vision calls (plate photos, PRD 5.6). Base64, never logged. */
  image?: { data: string; mimeType: string };
}

/** Pull the JSON payload out of a reply (models sometimes wrap it in ``` fences). */
function extractJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return (fenced ? fenced[1] : trimmed).trim();
}

function describeZodError(error: ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "response"}: ${issue.message}`)
    .join("; ");
}

function isServiceUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    // 503 = overloaded; 504 = upstream deadline expired (long/hung generation
    // surfaces as DEADLINE_EXCEEDED). Both are transient and worth retrying.
    (error.status === 503 || error.status === 504)
  );
}

function isQuotaExhausted(error: unknown): boolean {
  // 429 RESOURCE_EXHAUSTED: the free-tier per-model daily request cap. Waiting
  // won't help within a request — move straight to the next model, whose
  // quota bucket is separate.
  return error instanceof ApiError && error.status === 429;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Backoff for a retry attempt: the configured delay +-25%, spread out across
 * processes so simultaneous requests do not all hammer the API on the same
 * millisecond after a shared overload. */
function retryDelay(attempt: number): number {
  const base =
    RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

/**
 * Run `run` against each model in turn. Each model gets an equal share of the
 * overall deadline, so a primary that keeps timing out can never starve the
 * fallback (a single 20s attempt + backoffs would otherwise burn the whole
 * budget). Within its share a model retries a 503/504 at most twice with a
 * short backoff (~2s and ~8s, jittered). A 429 quota failure abandons the current model
 * immediately — the fallback has its own daily bucket. Every attempt gets a
 * per-attempt timeout, and the whole thing stops at CALL_DEADLINE_MS.
 */
async function withServiceRetries<T>(
  models: string[],
  run: (model: string, timeoutMs: number) => Promise<T>,
  options: ServiceRetryOptions = {}
): Promise<T> {
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const deadlineMs = options.deadlineMs ?? CALL_DEADLINE_MS;
  const maxRetries = options.maxRetries ?? RETRY_DELAYS_MS.length;
  const deadline = Date.now() + deadlineMs;
  const modelBudgetMs = Math.floor(deadlineMs / models.length);
  let quotaExhausted = false;
  for (const model of models) {
    const modelDeadline = Math.min(deadline, Date.now() + modelBudgetMs);
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const timeoutMs = Math.min(attemptTimeoutMs, modelDeadline - Date.now());
      // This model's budget is spent — leave room for the next one instead of
      // starting an attempt the API would reject.
      if (timeoutMs < MIN_ATTEMPT_TIMEOUT_MS) break;
      try {
        return await run(model, timeoutMs);
      } catch (error) {
        if (!isServiceUnavailable(error) && !isQuotaExhausted(error)) throw error;
        const status = error instanceof ApiError ? error.status : 0;
        console.error(
          `AI call failed: model=${model} status=${status} attempt=${attempt + 1}` +
            (isQuotaExhausted(error) ? " (quota — failing over)" : " (will retry)")
        );
        if (isQuotaExhausted(error)) {
          quotaExhausted = true;
          break;
        }
        if (attempt < maxRetries) {
          await sleep(retryDelay(attempt));
        }
      }
    }
  }
  throw new AiError(
    quotaExhausted ? DAILY_QUOTA_MESSAGE : SERVICE_BUSY_MESSAGE
  );
}

/** Primary model first, then every GEMINI_FALLBACK_MODEL (comma-separated) */
function modelsFor(model: string): string[] {
  return [model, ...FALLBACK_MODELS.filter((name) => name !== model)];
}

/**
 * Ask the model for JSON and validate it with Zod (PRD 9): JSON-only output,
 * parse, validate, retry ONCE with the validation error appended, then a
 * clean AiError.
 */
export async function generateJSON<T>(
  prompt: string,
  schema: ZodType<T>,
  options: GenerateJsonOptions = {}
): Promise<T> {
  if (TEST_MODE) {
    const cached = testModeCache.get(schema) as T | undefined;
    if (cached !== undefined) return cached;
  }
  const ai = getClient();
  const model = options.image ? VISION_MODEL : MODEL;
  let lastProblem = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const promptText =
      attempt === 0
        ? prompt
        : `${prompt}\n\nYour previous reply could not be used: ${lastProblem}\nReply again with ONLY valid JSON matching the required shape — no commentary.`;
    const contents: string | Content[] = options.image
      ? [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: options.image.mimeType, data: options.image.data } },
              { text: promptText },
            ],
          },
        ]
      : promptText;

    const response = await withServiceRetries(modelsFor(model), (modelName, timeoutMs) =>
      ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          responseMimeType: "application/json",
          temperature: options.temperature ?? 0.7,
          ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
          httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } },
        },
      })
    );

    try {
      const parsed = schema.parse(JSON.parse(extractJson(response.text ?? "")));
      if (TEST_MODE) testModeCache.set(schema, parsed);
      return parsed;
    } catch (error) {
      if (error instanceof SyntaxError) {
        lastProblem = `the reply was not valid JSON (${error.message})`;
      } else if (error instanceof ZodError) {
        lastProblem = `the JSON did not match the schema (${describeZodError(error)})`;
      } else {
        throw error;
      }
    }
  }

  throw new AiError("The AI kept returning an answer we couldn't read. Please try again in a moment.");
}

/** Stream a plain-text reply for `messages` (used by the coach chatbot). */
export async function* streamText(
  messages: ChatMessage[],
  system: string
): AsyncGenerator<string> {
  if (TEST_MODE) {
    yield "Test mode is on (AI_TEST_MODE=1), so this reply is canned and no AI quota was used.";
    return;
  }
  const ai = getClient();
  const stream = await withServiceRetries(
    modelsFor(MODEL),
    (modelName, timeoutMs) =>
      ai.models.generateContentStream({
        model: modelName,
        contents: messages.map((message) => ({
          role: message.role,
          parts: [{ text: message.content }],
        })),
        config: {
          systemInstruction: system,
          httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } },
        },
      }),
    { attemptTimeoutMs: STREAM_ATTEMPT_TIMEOUT_MS, deadlineMs: STREAM_DEADLINE_MS, maxRetries: 0 }
  );
  for await (const chunk of stream) {
    if (chunk.text) yield chunk.text;
  }
}
