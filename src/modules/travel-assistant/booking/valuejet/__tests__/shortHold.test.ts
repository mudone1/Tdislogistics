import { describe, it, expect } from "@jest/globals";
import { leavesWithinAnHour } from "../kiuTerminal";

describe("ValueJet flight leaving within the hour (plain 8X)", () => {
  const now = new Date("2026-12-15T12:00:00Z"); // 13:00 in Lagos
  it("a flight at 13:45 Lagos time leaves within the hour", () => {
    expect(leavesWithinAnHour("2026-12-15", "13:45", now)).toBe(true);
  });
  it("a flight at 14:30 does not", () => {
    expect(leavesWithinAnHour("2026-12-15", "14:30", now)).toBe(false);
  });
  it("a flight tomorrow does not", () => {
    expect(leavesWithinAnHour("2026-12-16", "06:00", now)).toBe(false);
  });
  it("no time known: normal time limit", () => {
    expect(leavesWithinAnHour("2026-12-15", null, now)).toBe(false);
  });
});
