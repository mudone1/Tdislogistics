import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { jsonCompletion, visionJsonCompletion } from "../llmClient";

// Free Mistral, then free Groq, then paid Gemini Flash (TDIS, 2026-12-20).
const realFetch = global.fetch;
const env = { ...process.env };
let asked: string[];

function answer(working: string[]) {
  global.fetch = jest.fn(async (url: unknown) => {
    const u = String(url);
    const who = u.includes("mistral") ? "Mistral" : u.includes("groq") ? "Groq" : "Gemini";
    asked.push(who === "Gemini" ? `Gemini ${/models\/([^:]+)/.exec(u)![1]}` : who);
    if (!working.includes(who)) return new Response('{"message":"no"}', { status: 500 });
    const text = `{"by":"${who}"}`;
    return Response.json(who === "Gemini" ? { candidates: [{ content: { parts: [{ text }] } }] } : { choices: [{ message: { content: text } }] });
  }) as unknown as typeof fetch;
}

describe("AI provider order", () => {
  beforeEach(() => {
    asked = [];
    for (const k of Object.keys(process.env)) if (/^(MISTRAL|GEMINI|GROQ)_/.test(k)) delete process.env[k];
    Object.assign(process.env, { MISTRAL_API_KEY: "test", GROQ_API_KEY: "test", GEMINI_API_KEY: "test" });
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = realFetch;
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  for (const [kind, call] of [
    ["text", () => jsonCompletion([{ role: "user", content: "x" }])],
    ["pictures", () => visionJsonCompletion("x", ["data:image/png;base64,AAAA"])],
  ] as const) {
    it(`${kind}: the paid one only when both free ones fail`, async () => {
      answer(["Mistral", "Groq", "Gemini"]);
      expect(await call()).toBe('{"by":"Mistral"}');
      expect(asked).toEqual(["Mistral"]);

      asked = [];
      answer(["Groq", "Gemini"]);
      expect(await call()).toBe('{"by":"Groq"}');
      expect(asked).toEqual(["Mistral", "Groq"]);

      asked = [];
      answer(["Gemini"]);
      expect(await call()).toBe('{"by":"Gemini"}');
      expect(asked).toEqual(["Mistral", "Groq", "Gemini gemini-flash-latest"]);
    });
  }
});
