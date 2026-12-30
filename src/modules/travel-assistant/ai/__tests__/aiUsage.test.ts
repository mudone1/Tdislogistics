import { beforeEach, describe, expect, it, jest } from "@jest/globals";

jest.mock("../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
import { costOf, pictureAllowed, postDailyUsage, recordAiCall, usageCommand, type UsageStore } from "../aiUsage";

const rows = new Map<string, string>();
const told = new Map<string, string>();
let limit: string | null = null;
const store: UsageStore = {
  add: async (k, v) => void rows.set(k, v),
  day: async (d) => [...rows].filter(([k]) => k.startsWith(`${d}:`)).map(([, v]) => v),
  clear: async () => {},
  getLimit: async () => limit,
  setLimit: async (v) => void (limit = v),
  tell: async (k, t) => void (told.has(k) || told.set(k, t)),
};
const now = new Date("2027-01-05T10:00:00Z");
const tokens = { promptTokenCount: 6000, candidatesTokenCount: 200, thoughtsTokenCount: 800 };
const read = async (n: number, use: "picture" | "vision" | "text" = "picture", at = now) => {
  for (let i = 0; i < n; i++) await recordAiCall(use, "gemini-3.8-flash", tokens, store, at);
};

beforeEach(() => {
  rows.clear();
  told.clear();
  limit = null;
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("AI use (TDIS, 2026-12-30)", () => {
  it("cost from the tokens: Flash doubles in January, kept tokens are cheap, Lite is cheaper", () => {
    expect(costOf("gemini-3.8-flash", tokens, new Date("2026-12-30T10:00:00Z"))).toBeCloseTo(0.00825, 6);
    expect(costOf("gemini-3.8-flash", tokens, now)).toBeCloseTo(0.0165, 6);
    expect(costOf("gemini-3.8-flash", { ...tokens, cachedContentTokenCount: 5000 }, now)).toBeCloseTo(0.00975, 6);
    expect(costOf("gemini-3.5-flash-lite", tokens, now)).toBeCloseTo(0.0043, 6);
  });

  it("warns once at 80%, tells once at the limit, then stops ordinary pictures", async () => {
    limit = "20";
    await read(15);
    expect(told.size).toBe(0);
    await read(3);
    expect([...told.keys()]).toEqual(["ai-warning-2027-01-05-20"]);
    expect([...told.values()][0]).toContain("16 of 20");
    expect(await pictureAllowed(store, now)).toBe(true);
    await read(2);
    expect(told.size).toBe(2);
    expect([...told.values()][1]).toContain("ai limit 120");
    expect(await pictureAllowed(store, now)).toBe(false);
  });

  it("asked-for pictures and typed messages don't use up the limit", async () => {
    limit = "20";
    await read(30, "vision");
    await read(30, "text");
    expect(told.size).toBe(0);
    expect(await pictureAllowed(store, now)).toBe(true);
  });

  it("starts again at midnight in Lagos", async () => {
    limit = "20";
    await read(20, "picture", new Date("2027-01-05T22:59:00Z"));
    expect(await pictureAllowed(store, new Date("2027-01-05T22:59:30Z"))).toBe(false);
    expect(await pictureAllowed(store, new Date("2027-01-05T23:01:00Z"))).toBe(true);
  });

  it("ai limit 400 raises it at once; a silly number changes nothing", async () => {
    limit = "20";
    await read(20);
    expect(await usageCommand(400, store, now)).toContain("20 of 400");
    expect(await pictureAllowed(store, now)).toBe(true);
    expect(await usageCommand(5, store, now)).toContain("Nothing was changed");
    expect(limit).toBe("400");
  });

  it("the morning summary: yesterday's use and how long $30 lasts; nothing when unused", async () => {
    expect(await postDailyUsage(store, now)).toBe(false);
    await read(100, "picture", new Date("2027-01-04T10:00:00Z"));
    expect(await postDailyUsage(store, now)).toBe(true);
    const text = [...told.values()].pop()!;
    expect(text).toContain("AI use, 4 January");
    expect(text).toContain("100 of 300");
    expect(text).toContain("$1.65");
    expect(text).toContain("$30 lasts about 18 days");
  });

  it("no database: pictures are still read, and counting never fails a read", async () => {
    const down = { ...store, day: async () => Promise.reject(new Error("down")), add: async () => Promise.reject(new Error("down")) };
    expect(await pictureAllowed(down, now)).toBe(true);
    await expect(recordAiCall("picture", "gemini", {}, down, now)).resolves.toBeUndefined();
  });
});
