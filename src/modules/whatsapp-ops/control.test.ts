import { describe, it, expect, vi } from "vitest";

// control.ts imports the Prisma client module; these tests cover the pure parts only.
vi.mock("../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));

const { validateControlChange, OpsRequestError } = await import("./control");
const { lagosDayStart, summariseToday } = await import("./status");

describe("validateControlChange", () => {
  const ok = { scope: "GLOBAL", action: "PAUSE", reason: "Duplicate replies in group", expectedVersion: 0 };

  it("accepts a well-formed change", () => {
    expect(validateControlChange(ok)).toMatchObject({ scope: "GLOBAL", action: "PAUSE" });
  });

  it("rejects unknown scopes/actions, short reasons and a missing version", () => {
    for (const bad of [
      { ...ok, scope: "EVERYTHING" },
      { ...ok, action: "STOP" },
      { ...ok, reason: "x" },
      { ...ok, expectedVersion: undefined },
    ]) {
      expect(() => validateControlChange(bad)).toThrow(OpsRequestError);
    }
  });
});

describe("Lagos day boundaries", () => {
  it("starts 'today' at 00:00 Lagos = 23:00 UTC the day before", () => {
    expect(lagosDayStart(new Date("2026-12-10T12:00:00Z")).toISOString()).toBe("2026-12-09T23:00:00.000Z");
    // 23:30 UTC is already 00:30 the next day in Lagos
    expect(lagosDayStart(new Date("2026-12-10T23:30:00Z")).toISOString()).toBe("2026-12-10T23:00:00.000Z");
  });
});

describe("summariseToday", () => {
  it("never counts an incoming message as a reply, and separates failures and deferrals", () => {
    const g = (direction: string, outcome: string, n: number) => ({ direction, outcome, _count: { _all: n } });
    expect(
      summariseToday([g("IN", "ANSWERED", 5), g("IN", "IGNORED", 7), g("IN", "DEFERRED", 2), g("IN", "RECEIVED", 1), g("OUT", "SENT", 4), g("OUT", "READ", 3), g("OUT", "FAILED", 1)])
    ).toEqual({ received: 15, sent: 7, answered: 5, failedSends: 1, deferred: 2, ignored: 7 });
  });
});
