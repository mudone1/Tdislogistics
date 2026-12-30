import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
jest.mock("../aiUsage", () => ({ recordAiCall: (...a: unknown[]) => counted(...a) }));
const counted = jest.fn(async (..._a: unknown[]) => {});
import { jsonCompletion, visionJsonCompletion } from "../llmClient";

// Text: free Mistral, free Groq, then paid Gemini Flash. Pictures: Gemini (TDIS, 2026-12-20).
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

  it("text: the paid one only when both free ones fail", async () => {
    const call = () => jsonCompletion([{ role: "user", content: "x" }]);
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

  it("one picture: a slow Gemini model leaves a turn for all four", async () => {
    let now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const waits: number[] = [];
    jest.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      waits.push(ms);
      return new AbortController().signal;
    });
    global.fetch = jest.fn(async (url: unknown) => {
      if (String(url).includes("mistral")) return new Response("{}", { status: 402 });
      now += waits[waits.length - 1];
      throw new DOMException("slow", "TimeoutError");
    }) as unknown as typeof fetch;
    await expect(visionJsonCompletion("x", ["data:image/png;base64,AAAA"])).rejects.toThrow("Every AI provider failed");
    expect(waits.slice(0, 4)).toEqual([16_000, 8_000, 8_000, 8_000]);
  });

  it("pictures: Gemini reads them, Mistral only when it can't, Groq never", async () => {
    const call = () => visionJsonCompletion("x", ["data:image/png;base64,AAAA"]);
    answer(["Mistral", "Groq", "Gemini"]);
    expect(await call()).toBe('{"by":"Gemini"}');
    expect(asked).toEqual(["Gemini gemini-flash-latest"]);

    asked = [];
    answer(["Mistral", "Groq"]);
    expect(await call()).toBe('{"by":"Mistral"}');

    asked = [];
    answer(["Groq"]);
    await expect(call()).rejects.toThrow("Every AI provider failed");
    expect(asked).not.toContain("Groq");
  });
});

describe("counting paid requests (TDIS, 2026-12-30)", () => {
  afterEach(() => {
    global.fetch = realFetch;
    process.env = { ...env };
  });
  it("every answered Gemini request is counted once, with its tokens; free ones aren't", async () => {
    Object.assign(process.env, { MISTRAL_API_KEY: "test", GEMINI_API_KEY: "test" });
    const usageMetadata = { promptTokenCount: 10 };
    global.fetch = jest.fn(async () => Response.json({ modelVersion: "gemini-3.8-flash", usageMetadata, candidates: [{ content: { parts: [{ text: "{}" }] } }] })) as unknown as typeof fetch;
    counted.mockClear();
    await visionJsonCompletion("x", ["data:image/png;base64,AA"], "picture");
    expect(counted.mock.calls).toEqual([["picture", "gemini-3.8-flash", usageMetadata]]);

    counted.mockClear();
    global.fetch = jest.fn(async () => Response.json({ choices: [{ message: { content: "{}" } }] })) as unknown as typeof fetch;
    await jsonCompletion([{ role: "user", content: "x" }]);
    expect(counted).not.toHaveBeenCalled();
  });
});
