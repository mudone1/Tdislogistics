import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
const counted = jest.fn(async (..._a: unknown[]) => {});
jest.mock("../aiUsage", () => ({ recordAiCall: (...a: unknown[]) => counted(...a) }));
import type { ConversationSlots } from "../../core/types";
import { freeGoogleLine, jsonCompletion, visionJsonCompletion } from "../llmClient";
import { plainQuoteMessages } from "../plainQuote";

const slots = (more: Partial<ConversationSlots> = {}) =>
  ({ origin: null, destination: null, date: null, returnDate: null, isRoundTrip: false, adults: null, children: null, infants: null, airline: null, cabinClass: null, passengerTitle: null, passengerFirstName: null, passengerLastName: null, passengerPhone: null, passengerEmail: null, passengerDateOfBirth: null, pendingDepartureTimeOptions: null, pendingReturnTimeOptions: null, selectedDepartureTime: null, selectedReturnTime: null, pendingTitleConfirmation: null, additionalPassengers: null, pendingAdditionalTitleConfirmations: null, pendingAdditionalDateOfBirthConfirmations: null, ...more }) as ConversationSlots;

// Google's free plan: quotes and news only, customer details stay off it (TDIS, 2026-12-30).
describe("what may go to Google's free plan", () => {
  it("a plain flight question may", () => {
    for (const m of ["How much is Lagos to Abuja tomorrow morning?", "cheapest flight from Port Harcourt to Lagos on 5th Jan, 2 adults", "What about Air Peace?", "Q LOS ABV 2 Jan business class", "abuja lagos 2027-01-04 return 2027-01-09"])
      expect([m, plainQuoteMessages(m, slots()) !== null]).toEqual([m, true]);
  });
  it("anything that could be a customer's detail may not", () => {
    for (const m of [
      "Lagos to Abuja tomorrow for Musa Bello",
      "lagos to abuja tomorrow for musa bello",
      "Lagos to Abuja tomorrow Mrs Adaeze",
      "book Lagos to Abuja tomorrow",
      "Lagos to Abuja tomorrow 08000000000",
      "Lagos to Abuja tomorrow 0800 000 0000",
      "Lagos to Abuja tomorrow a@example.com",
      "what time is my flight to Lagos, PNR AB12CD",
      "Lagos to Abuja, passport A00000000",
      "who is the manager in Lagos?",
      "yes",
    ])
      expect([m, plainQuoteMessages(m, slots())]).toEqual([m, null]);
  });
  it("not once the chat remembers a passenger or a booking choice", () => {
    for (const more of [{ passengerLastName: "Bello" }, { passengerPhone: "08000000000" }, { passengerDateOfBirth: "1990-01-01" }, { additionalPassengers: [{ type: "ADULT", firstName: "Musa", lastName: "Bello", title: null, dateOfBirth: null }] }, { pendingTitleConfirmation: { firstName: "Musa", lastName: "Bello" } }] as Partial<ConversationSlots>[])
      expect(plainQuoteMessages("Lagos to Abuja tomorrow", slots(more))).toBeNull();
  });
});

describe("the free Google key", () => {
  const realFetch = global.fetch;
  const env = { ...process.env };
  let sent: { who: string; body: string }[];
  const answer = (working: string[]) => {
    global.fetch = jest.fn(async (url: unknown, init: unknown) => {
      const { headers, body } = init as { headers: Record<string, string>; body: string };
      const u = String(url);
      const who = u.includes("mistral") ? "Mistral" : u.includes("groq") ? "Groq" : headers["x-goog-api-key"]!;
      sent.push({ who, body });
      if (!working.includes(who)) return new Response("{}", { status: 402 });
      return Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }], choices: [{ message: { content: "{}" } }] });
    }) as unknown as typeof fetch;
  };
  beforeEach(() => {
    sent = [];
    counted.mockClear();
    for (const k of Object.keys(process.env)) if (/^(MISTRAL|GEMINI|GROQ)_/.test(k)) delete process.env[k];
    Object.assign(process.env, { MISTRAL_API_KEY: "m", GROQ_API_KEY: "g", GEMINI_API_KEY: "paid", GEMINI_FREE_API_KEY: "free" });
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = realFetch;
    process.env = { ...env };
    jest.restoreAllMocks();
  });
  const full = [{ role: "user" as const, content: "SECRET Bello" }];
  const plain = [{ role: "user" as const, content: "Lagos to Abuja" }];

  it("comes before the paid one, gets only the plain text, and isn't counted as spending", async () => {
    answer(["free", "paid"]);
    await jsonCompletion(full, plain);
    expect(sent.map((s) => s.who)).toEqual(["Mistral", "Groq", "free"]);
    expect(sent[2]!.body).toContain("Lagos to Abuja");
    expect(sent[2]!.body).not.toContain("SECRET");
    expect(counted).not.toHaveBeenCalled();
  });
  it("when it refuses, the paid one still answers and is counted", async () => {
    answer(["paid"]);
    await jsonCompletion(full, plain);
    expect(sent.map((s) => s.who)).toEqual(["Mistral", "Groq", "free", "paid"]);
    expect(counted).toHaveBeenCalledTimes(1);
  });
  it("never gets a booking or a picture", async () => {
    answer(["paid"]);
    await jsonCompletion(full);
    await visionJsonCompletion("x", ["data:image/png;base64,AAAA"]);
    expect(sent.map((s) => s.who)).not.toContain("free");
  });
  it("the control room can see whether it answers", async () => {
    answer(["free"]);
    expect(await freeGoogleLine()).toBe("Gemini fallback key is working");
    expect(sent.map((s) => s.who)).toEqual(["free"]);
    answer([]);
    expect(await freeGoogleLine()).toContain("not answering");
    delete process.env.GEMINI_FREE_API_KEY;
    expect(await freeGoogleLine()).toContain("not set");
    expect(counted).not.toHaveBeenCalled();
  });
  it("a slow model leaves a turn for the next one", async () => {
    let now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    let wait = 0;
    jest.spyOn(AbortSignal, "timeout").mockImplementation((ms) => ((wait = ms), new AbortController().signal));
    const asked: string[] = [];
    global.fetch = jest.fn(async (url: unknown) => {
      asked.push(/models\/([^:]+)/.exec(String(url))![1]!);
      if (asked.length > 1) return Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] });
      now += wait;
      throw new DOMException("slow", "TimeoutError");
    }) as unknown as typeof fetch;
    expect(await freeGoogleLine()).toBe("Gemini fallback key is working");
    expect(asked).toEqual(["gemini-flash-lite-latest", "gemini-3.5-flash-lite"]);
  });
  it("without the key, everything is as before", async () => {
    delete process.env.GEMINI_FREE_API_KEY;
    answer(["paid"]);
    await jsonCompletion(full, plain);
    expect(sent.map((s) => s.who)).toEqual(["Mistral", "Groq", "paid"]);
  });
});
