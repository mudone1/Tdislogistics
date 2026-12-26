import { describe, it, expect } from "@jest/globals";
import { parseRescheduleText } from "../rescheduleRequest";

// The dates in here ("20 Dec") are read against this day, whatever day the tests run.
beforeAll(() => void jest.useFakeTimers({ now: new Date("2026-12-10T12:00:00Z"), advanceTimers: true }));
afterAll(() => void jest.useRealTimers());

describe("Q USF text (read like an R)", () => {
  it("route and date", () => {
    const r = parseRescheduleText("ABV-LOS 20 Dec");
    expect([r.origin, r.destination, r.date.slice(5)]).toEqual(["ABV", "LOS", "12-20"]);
  });
  it("replying to a message: its route and date are used", () => {
    const r = parseRescheduleText("", parseRescheduleText("Asaba to Lagos 21 Dec"));
    expect([r.origin, r.destination, r.date.slice(5)]).toEqual(["ABB", "LOS", "12-21"]);
  });
});
