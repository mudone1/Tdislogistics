import { recordAiCall, type AiUse, type GeminiUsage } from "./aiUsage";
import { groqJsonCompletion } from "./groqClient";

// The app's single entry point for every LLM call: the conversational
// assistant (ConversationOrchestrator, SalesReportAssistant) and every
// image/OCR extraction (passport/ID, ticket, payment receipt, sales-report
// screenshot, airline detection).
//
// Provider chain (each step only runs if its API key is set, and only after
// the previous step failed). Pictures go to Gemini first, then Mistral;
// the order for text is:
//   1. Mistral  (MISTRAL_API_KEY) — free API plan, generous token limits,
//      mistral-small is multimodal so it covers chat AND OCR.
//   2. Groq     (GROQ_API_KEY)    — free, but only 8k tokens/minute, about
//      one assistant message.
//   3. Google's free plan (GEMINI_FREE_API_KEY, a project WITHOUT billing) —
//      quotes and news only. Its terms let Google's staff read what is sent,
//      so it gets only what a caller hands over as `free`, never customer
//      details (see plainQuote.ts; TDIS, 2026-12-30). Never pictures.
//   4. Gemini   (GEMINI_API_KEY)  — Flash, PAID since 2026-12-20, so it runs
//      only when both free ones have failed (the user's choice, to save money).
//
// HISTORY: Muse (Meta) was the primary until 2026-12-03, when its API key
// started returning 402 billing_not_configured. Gemini replaced it the same
// day, then Mistral was put in front because Gemini's free tier was
// overloaded and paying for an AI provider isn't wanted yet.
//
// Model IDs use each provider's "-latest" aliases where possible because
// providers retire versions often; every one is overridable without a code
// change (MISTRAL_MODEL / MISTRAL_VISION_MODEL / GEMINI_MODEL /
// GEMINI_VISION_MODEL).

// ── Shared ────────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

type Kind = "text" | "vision";

// Vercel kills the whole request at 60s (maxDuration in the quote route).
// One hung provider call used to eat the entire budget (seen live:
// FUNCTION_INVOCATION_TIMEOUT), so every attempt has its own cap and the
// whole chain shares one deadline, with time kept back for the providers
// after the one running.
const ATTEMPT_TIMEOUT_MS: Record<Kind, number> = { text: 20_000, vision: 30_000 };
const CHAIN_BUDGET_MS = 48_000;
const RESERVE_PER_LATER_STEP_MS = 8_000;
const RETRY_DELAY_MS = 1500;
// One picture: time kept back for each Gemini model after the one running, so
// a slow model can't use up the turn of the others (TDIS, 2026-12-23). Most
// pictures are read in under 10 s.
const RESERVE_PER_LATER_MODEL_MS = 8_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dedupe = (list: string[]) => [...new Set(list)];

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Pulls a readable message out of an error body (Gemini: error.message;
// Mistral/OpenAI-style: message or error.message).
function errorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error?: { message?: string } | string };
    const msg =
      (typeof parsed.error === "object" && parsed.error?.message) ||
      (typeof parsed.error === "string" && parsed.error) ||
      (typeof parsed.message === "string" && parsed.message);
    if (msg) return String(msg).slice(0, 200);
  } catch {
    // not JSON — fall through
  }
  return body.slice(0, 200);
}

class Deadline {
  private readonly endsAt: number;
  constructor(ms: number) {
    this.endsAt = Date.now() + ms;
  }
  remaining(): number {
    return this.endsAt - Date.now();
  }
}

// Runs one HTTP call per model in order, with a per-attempt timeout, one
// quick retry on 429/503, and failover to the next model on 404/429/503 or
// a timeout. Any other error (bad key, bad request) stops this provider
// immediately — it would fail the same way on every model.
async function tryModels(
  provider: string,
  kind: Kind,
  models: string[],
  deadline: Deadline,
  request: (model: string, signal: AbortSignal) => Promise<Response>,
  extractText: (data: unknown, model: string) => string,
  everyModelGetsATurn = false
): Promise<string> {
  const failures: string[] = [];

  for (const [i, model] of models.entries()) {
    const keptBack = everyModelGetsATurn ? (models.length - 1 - i) * RESERVE_PER_LATER_MODEL_MS : 0;
    // Leave a little time for the next provider in the chain.
    if (deadline.remaining() < 3_000) {
      failures.push(`${model}: skipped (time budget used up)`);
      continue;
    }

    const send = async (): Promise<Response | null> => {
      try {
        const left = deadline.remaining();
        const turn = keptBack ? Math.min(left, Math.max(RESERVE_PER_LATER_MODEL_MS, left - keptBack)) : left;
        const timeout = Math.max(1_000, Math.min(ATTEMPT_TIMEOUT_MS[kind], turn));
        return await request(model, AbortSignal.timeout(timeout));
      } catch (err) {
        failures.push(`${model}: ${err instanceof Error && err.name === "TimeoutError" ? "timed out" : describe(err)}`);
        return null;
      }
    };

    let res = await send();
    if (!res) continue;
    if ((res.status === 503 || res.status === 429) && deadline.remaining() > RETRY_DELAY_MS + 5_000) {
      await sleep(RETRY_DELAY_MS);
      const retried = await send();
      if (!retried) continue;
      res = retried;
    }

    if (res.ok) {
      return extractText(await res.json(), model);
    }

    const detail = `${model}: HTTP ${res.status} ${errorMessage(await res.text().catch(() => ""))}`;
    if (res.status !== 429 && res.status !== 404 && res.status !== 503) {
      throw new Error(`${provider} ${kind} request failed (${detail})`);
    }
    failures.push(detail);
    console.warn(`[${provider.toLowerCase()}] ${kind} ${detail} — trying next model`);
  }

  throw new Error(`${provider} ${kind} failed on every model — ${failures.join(" | ") || "no models configured"}`);
}

function parseDataUrl(url: string): { mime: string; data: string } {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(url);
  if (!match) throw new Error("Vision expects base64 data URLs (data:<mime>;base64,...)");
  return { mime: match[1], data: match[2] };
}

// ── Mistral (primary) ─────────────────────────────────────────────────────

const MISTRAL_URL = "https://api.mistral.ai/v1/chat/completions";
const MISTRAL_DEFAULT_MODEL = "mistral-small-latest";
const MISTRAL_FALLBACK_MODELS = ["mistral-medium-latest"];

function mistralModels(kind: Kind): string[] {
  const primary =
    kind === "vision"
      ? process.env.MISTRAL_VISION_MODEL || process.env.MISTRAL_MODEL || MISTRAL_DEFAULT_MODEL
      : process.env.MISTRAL_MODEL || MISTRAL_DEFAULT_MODEL;
  return dedupe([primary, ...MISTRAL_FALLBACK_MODELS]);
}

type MistralContent = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: string }>;

async function callMistral(
  kind: Kind,
  messages: Array<{ role: ChatMessage["role"]; content: MistralContent }>,
  temperature: number,
  deadline: Deadline
): Promise<string> {
  const apiKey = process.env.MISTRAL_API_KEY!;
  return tryModels(
    "Mistral",
    kind,
    mistralModels(kind),
    deadline,
    (model, signal) =>
      fetch(MISTRAL_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages, temperature, response_format: { type: "json_object" } }),
        signal,
      }),
    (data, model) => {
      const content = (data as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message
        ?.content;
      // Newer Mistral models may return content as an array of chunks.
      const text = Array.isArray(content)
        ? content.map((c: { text?: string }) => c?.text ?? "").join("")
        : typeof content === "string"
          ? content
          : "";
      if (!text) throw new Error(`Mistral ${kind} response had no text (${model})`);
      return text;
    }
  );
}

// ── Gemini (paid, last) ───────────────────────────────────────────────────────

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_DEFAULT_MODEL = "gemini-flash-latest";
// Each model has its own capacity pool, so when one returns 503 another
// sometimes still answers. Unknown names just 404 and are skipped.
const GEMINI_FALLBACK_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-lite-latest"];

// The free plan: the quick model first, each with its own turn. The first live
// try spent all its time waiting for gemini-flash-latest (TDIS, 2026-12-30).
const GEMINI_FREE_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.8-flash"];

function geminiModels(kind: Kind): string[] {
  const primary =
    kind === "vision"
      ? process.env.GEMINI_VISION_MODEL || process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL
      : process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  return dedupe([primary, ...GEMINI_FALLBACK_MODELS]);
}

type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };
interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

// System messages become systemInstruction; the rest map user->user,
// assistant->model. Consecutive same-role turns are merged and a leading
// model turn gets a placeholder user turn in front, since Gemini expects the
// conversation to start with the user and alternate.
function toGeminiConversation(messages: ChatMessage[]): { system: string | null; contents: GeminiContent[] } {
  const systemParts: string[] = [];
  const contents: GeminiContent[] = [];

  for (const m of messages) {
    if (m.role === "system") {
      systemParts.push(m.content);
      continue;
    }
    const role = m.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text: m.content });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }

  if (contents.length > 0 && contents[0].role === "model") {
    contents.unshift({ role: "user", parts: [{ text: "(conversation start)" }] });
  }

  return { system: systemParts.length ? systemParts.join("\n\n") : null, contents };
}

async function callGemini(
  kind: Kind,
  system: string | null,
  contents: GeminiContent[],
  temperature: number,
  deadline: Deadline,
  everyModelGetsATurn = false,
  use: AiUse = kind,
  free = false
): Promise<string> {
  const apiKey = free ? process.env.GEMINI_FREE_API_KEY! : process.env.GEMINI_API_KEY!;
  const body = JSON.stringify({
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    generationConfig: { temperature, responseMimeType: "application/json" },
  });

  const answered: { model: string; usage: GeminiUsage }[] = [];
  return tryModels(
    free ? "Gemini fallback" : "Gemini",
    kind,
    free ? GEMINI_FREE_MODELS : geminiModels(kind),
    deadline,
    (model, signal) =>
      fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal,
      }),
    (data, model) => {
      const d = data as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
        promptFeedback?: { blockReason?: string };
        usageMetadata?: GeminiUsage;
        modelVersion?: string;
      };
      answered.push({ model: d?.modelVersion ?? model, usage: d?.usageMetadata ?? {} });
      const parts = d?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => typeof p.text === "string" && !p.thought)
        .map((p) => p.text)
        .join("");
      if (!text) {
        const reason = d?.candidates?.[0]?.finishReason ?? d?.promptFeedback?.blockReason ?? "unknown";
        throw new Error(`Gemini ${kind} response had no text (${model}, reason: ${reason})`);
      }
      return text;
    },
    everyModelGetsATurn
  ).finally(async () => {
    if (free) return; // costs nothing, so it isn't counted
    // Paid for even when the answer was no use. Counting never fails the read.
    for (const a of answered) await recordAiCall(use, a.model, a.usage);
  });
}

// ── Chain ─────────────────────────────────────────────────────────────────

interface Step {
  name: string;
  enabled: boolean;
  run: (deadline: Deadline) => Promise<string>;
}

async function runChain(kind: Kind, steps: Step[]): Promise<string> {
  const active = steps.filter((s) => s.enabled);
  if (active.length === 0) {
    throw new Error("No AI provider configured — set MISTRAL_API_KEY, GEMINI_API_KEY or GROQ_API_KEY");
  }

  const deadline = new Deadline(CHAIN_BUDGET_MS);
  const errors: string[] = [];

  for (const [i, step] of active.entries()) {
    try {
      const later = active.length - 1 - i;
      const text = await step.run(new Deadline(deadline.remaining() - later * RESERVE_PER_LATER_STEP_MS));
      if (i > 0) console.log(`[llm] ${kind} answered by ${step.name}`);
      return text;
    } catch (err) {
      errors.push(`${step.name}: ${describe(err)}`);
      console.warn(`[llm] ${step.name} ${kind} failed, trying next provider:`, describe(err));
    }
  }

  throw new Error(`Every AI provider failed (${kind}). ${errors.join(" || ")}`);
}

// JSON-mode text completion. `free` is what may go to Google's free plan: only
// for text without any customer details. Left out, that plan is never asked.
export async function jsonCompletion(messages: ChatMessage[], free: ChatMessage[] | null = null): Promise<string> {
  return runChain("text", [
    {
      name: "Mistral",
      enabled: !!process.env.MISTRAL_API_KEY,
      run: (deadline) => callMistral("text", messages, 0.4, deadline),
    },
    {
      name: "Groq",
      enabled: !!process.env.GROQ_API_KEY,
      run: (deadline) => groqJsonCompletion(messages, () => deadline.remaining()),
    },
    {
      name: "Gemini fallback",
      enabled: !!process.env.GEMINI_FREE_API_KEY && !!free,
      run: (deadline) => {
        const { system, contents } = toGeminiConversation(free!);
        return callGemini("text", system, contents, 0.4, deadline, true, "text", true);
      },
    },
    {
      name: "Gemini",
      enabled: !!process.env.GEMINI_API_KEY,
      run: (deadline) => {
        const { system, contents } = toGeminiConversation(messages);
        return callGemini("text", system, contents, 0.4, deadline);
      },
    },
  ]);
}

/** One line for "ai usage" in the control room: does the free Google key answer? */
export async function freeGoogleLine(): Promise<string> {
  if (!process.env.GEMINI_FREE_API_KEY) return "Gemini fallback key is not set in Vercel";
  try {
    await callGemini("text", null, [{ role: "user", parts: [{ text: 'Answer with the JSON {"ok": true}' }] }], 0, new Deadline(17_000), true, "text", true);
    return "Gemini fallback key is working";
  } catch (err) {
    return `Gemini fallback key is not answering (${describe(err).slice(0, 250)})`;
  }
}

// JSON-mode extraction from one or more images (OCR of IDs, tickets,
// receipts, sales screenshots). Each image is a data URL.
// Gemini reads them all, for accuracy (TDIS, 2026-12-20); Mistral only when
// Gemini can't answer, so a picture still gets read.
export async function visionJsonCompletion(prompt: string, imageDataUrls: string[], use: AiUse = "vision"): Promise<string> {
  return runChain("vision", [
    {
      name: "Gemini",
      enabled: !!process.env.GEMINI_API_KEY,
      run: (deadline) => {
        const parts: GeminiPart[] = [
          { text: prompt },
          ...imageDataUrls.map((url) => {
            const { mime, data } = parseDataUrl(url);
            return { inline_data: { mime_type: mime, data } };
          }),
        ];
        // Several pictures at once (a sales report) can need a model's full time.
        return callGemini("vision", null, [{ role: "user", parts }], 0.1, deadline, imageDataUrls.length === 1, use);
      },
    },
    {
      name: "Mistral",
      enabled: !!process.env.MISTRAL_API_KEY,
      run: (deadline) =>
        callMistral(
          "vision",
          [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                ...imageDataUrls.map((url) => ({ type: "image_url" as const, image_url: url })),
              ],
            },
          ],
          0.1,
          deadline
        ),
    },
  ]);
}
