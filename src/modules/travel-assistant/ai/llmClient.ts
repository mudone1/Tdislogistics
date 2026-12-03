import { groqJsonCompletion, groqVisionJsonCompletion } from "./groqClient";

// The app's single entry point for every LLM call: the conversational
// assistant (ConversationOrchestrator, SalesReportAssistant) and every
// image/OCR extraction (passport/ID, ticket, payment receipt, sales-report
// screenshot, airline detection).
//
// CHANGED (2026-12-03): Google Gemini replaces Meta's Muse as the primary
// provider. Gemini Flash is natively multimodal, so the same model family
// serves both the text and the vision path. Groq stays as an automatic
// fallback when GROQ_API_KEY is set — same "never bet the whole app on one
// provider" reasoning the Muse integration had.
//
// Uses Gemini's native generateContent REST API (not the OpenAI-compatible
// shim) with responseMimeType=application/json, which is the documented way
// to force a JSON-only reply.
//
// Model IDs are overridable without a code change (GEMINI_MODEL /
// GEMINI_VISION_MODEL) because Google retires Flash versions often. The
// fallback alias `gemini-flash-latest` always points at Google's current
// stable Flash, so a retired pinned model degrades to "latest" instead of
// breaking every request.
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-3.8-flash";
// Tried in order after the primary. Each Flash version has its own capacity
// pool, so when one returns 503 "high demand" (seen live 2026-12-03 on the
// first day of this integration) another usually still answers.
const FALLBACK_MODELS = ["gemini-3.6-flash", "gemini-flash-latest"];

function textModels(): string[] {
  return dedupe([process.env.GEMINI_MODEL || DEFAULT_MODEL, ...FALLBACK_MODELS]);
}

function visionModels(): string[] {
  return dedupe([process.env.GEMINI_VISION_MODEL || process.env.GEMINI_MODEL || DEFAULT_MODEL, ...FALLBACK_MODELS]);
}

const RETRY_DELAY_MS = 1500;
// Vercel kills the whole request at 60s (maxDuration in the quote route).
// Without a per-call limit one hung Gemini call ate the entire budget
// (seen live: FUNCTION_INVOCATION_TIMEOUT), so each attempt gets its own
// cap and the chain stops starting new Gemini attempts once the overall
// budget is spent, leaving time for the Groq fallback.
const ATTEMPT_TIMEOUT_MS = { text: 20_000, vision: 30_000 } as const;
const GEMINI_BUDGET_MS = 40_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function dedupe(list: string[]): string[] {
  return [...new Set(list)];
}

export class GeminiNotConfiguredError extends Error {
  constructor() {
    super("GEMINI_API_KEY is not set");
    this.name = "GeminiNotConfiguredError";
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };
interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

// "data:image/png;base64,AAAA" -> inline_data part. Every caller already
// sends data URLs (see the parsers), never remote http(s) URLs.
function dataUrlToPart(url: string): GeminiPart {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(url);
  if (!match) throw new Error("Gemini vision expects base64 data URLs (data:<mime>;base64,...)");
  return { inline_data: { mime_type: match[1], data: match[2] } };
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
  models: string[],
  system: string | null,
  contents: GeminiContent[],
  temperature: number,
  label: string
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiNotConfiguredError();

  const failures: string[] = [];
  const requestBody = JSON.stringify({
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    generationConfig: { temperature, responseMimeType: "application/json" },
  });

  const startedAt = Date.now();
  const attemptTimeout = label === "vision" ? ATTEMPT_TIMEOUT_MS.vision : ATTEMPT_TIMEOUT_MS.text;
  const remaining = () => GEMINI_BUDGET_MS - (Date.now() - startedAt);

  for (const model of models) {
    if (remaining() <= 0) {
      failures.push(`${model}: skipped (time budget used up)`);
      continue;
    }

    const send = async (): Promise<Response | null> => {
      try {
        return await fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: requestBody,
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(attemptTimeout, remaining()))),
        });
      } catch (err) {
        // Timeout or network error — treated like an overload: try the next model.
        failures.push(`${model}: ${err instanceof Error && err.name === "TimeoutError" ? "timed out" : describe(err)}`);
        return null;
      }
    };

    let res = await send();
    if (!res) continue;
    // One quick retry on a temporary overload/rate limit before moving on —
    // Gemini's 503 "high demand" often clears within a second or two.
    if ((res.status === 503 || res.status === 429) && remaining() > RETRY_DELAY_MS + 5_000) {
      await sleep(RETRY_DELAY_MS);
      const retried = await send();
      if (!retried) continue;
      res = retried;
    }

    if (res.ok) {
      const data = await res.json();
      const parts: Array<{ text?: string; thought?: boolean }> = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => typeof p.text === "string" && !p.thought)
        .map((p) => p.text)
        .join("");
      if (!text) {
        const reason = data?.candidates?.[0]?.finishReason ?? data?.promptFeedback?.blockReason ?? "unknown";
        throw new Error(`Gemini ${label} response had no text (${model}, reason: ${reason})`);
      }
      return text;
    }

    const body = await res.text().catch(() => "");
    const detail = `${model}: HTTP ${res.status} ${geminiErrorMessage(body)}`;
    // Fail over to the next model on a quota/rate limit (429), a retired or
    // unknown model (404), or a temporary overload (503). Anything else
    // (bad key, bad request) fails the same way on every model.
    if (res.status !== 429 && res.status !== 404 && res.status !== 503) {
      throw new Error(`Gemini ${label} request failed (${detail})`);
    }
    failures.push(detail);
    console.warn(`[gemini] ${label} ${detail} — trying next model`);
  }

  throw new Error(`Gemini ${label} request failed on every model — ${failures.join(" | ") || "no models configured"}`);
}

// Pulls just error.message out of Gemini's JSON error body, so the combined
// error stays readable when several models fail.
function geminiErrorMessage(body: string): string {
  try {
    const msg = (JSON.parse(body) as { error?: { message?: string } })?.error?.message;
    if (msg) return msg.slice(0, 200);
  } catch {
    // not JSON — fall through
  }
  return body.slice(0, 200);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// JSON-mode text completion. Gemini first; Groq on any Gemini failure when
// GROQ_API_KEY is configured.
export async function jsonCompletion(messages: ChatMessage[]): Promise<string> {
  try {
    const { system, contents } = toGeminiConversation(messages);
    return await callGemini(textModels(), system, contents, 0.4, "text");
  } catch (geminiErr) {
    if (!process.env.GROQ_API_KEY) throw geminiErr;
    console.warn("[llm] Gemini text failed, falling back to Groq:", describe(geminiErr));
    try {
      return await groqJsonCompletion(messages);
    } catch (groqErr) {
      throw new Error(`Both Gemini and Groq requests failed. Gemini: ${describe(geminiErr)} | Groq: ${describe(groqErr)}`);
    }
  }
}

// JSON-mode extraction from one or more images (OCR of IDs, tickets,
// receipts, sales screenshots). Each image is a data URL.
export async function visionJsonCompletion(prompt: string, imageDataUrls: string[]): Promise<string> {
  try {
    const contents: GeminiContent[] = [
      { role: "user", parts: [{ text: prompt }, ...imageDataUrls.map(dataUrlToPart)] },
    ];
    return await callGemini(visionModels(), null, contents, 0.1, "vision");
  } catch (geminiErr) {
    if (!process.env.GROQ_API_KEY) throw geminiErr;
    console.warn("[llm] Gemini vision failed, falling back to Groq:", describe(geminiErr));
    try {
      return await groqVisionJsonCompletion(prompt, imageDataUrls);
    } catch (groqErr) {
      throw new Error(
        `Both Gemini and Groq vision requests failed. Gemini: ${describe(geminiErr)} | Groq: ${describe(groqErr)}`
      );
    }
  }
}
