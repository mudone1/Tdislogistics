import { describe, it, expect } from "vitest";
import { shiftEnd, lagosTime } from "./shifts";

// Lagos is UTC+1: 07:00 Lagos = 06:00Z.
const at = (iso: string) => new Date(iso);
describe("shift ends (TDIS schedule)", () => {
  it("weekdays: 6–9, 9–5, 5–10, 10–6", () => {
    expect(shiftEnd(at("2026-12-21T06:00:00Z")).toISOString()).toBe("2026-12-21T08:00:00.000Z"); // Mon 7am -> 9am
    expect(shiftEnd(at("2026-12-21T08:00:00Z")).toISOString()).toBe("2026-12-21T16:00:00.000Z"); // Mon 9am exactly -> 5pm
    expect(shiftEnd(at("2026-12-21T18:30:00Z")).toISOString()).toBe("2026-12-21T21:00:00.000Z"); // Mon 7:30pm -> 10pm
    expect(shiftEnd(at("2026-12-21T22:00:00Z")).toISOString()).toBe("2026-12-22T05:00:00.000Z"); // Mon 11pm -> Tue 6am
    expect(shiftEnd(at("2026-12-22T02:00:00Z")).toISOString()).toBe("2026-12-22T05:00:00.000Z"); // Tue 3am -> 6am
  });
  it("weekends: 6–10, 10–2, 2–6, 6–10, 10–6", () => {
    expect(shiftEnd(at("2026-12-19T06:00:00Z")).toISOString()).toBe("2026-12-19T09:00:00.000Z"); // Sat 7am -> 10am
    expect(shiftEnd(at("2026-12-19T12:00:00Z")).toISOString()).toBe("2026-12-19T13:00:00.000Z"); // Sat 1pm -> 2pm
    expect(shiftEnd(at("2026-12-19T15:00:00Z")).toISOString()).toBe("2026-12-19T17:00:00.000Z"); // Sat 4pm -> 6pm
    expect(shiftEnd(at("2026-12-20T20:00:00Z")).toISOString()).toBe("2026-12-20T21:00:00.000Z"); // Sun 9pm -> 10pm
    expect(shiftEnd(at("2026-12-20T23:00:00Z")).toISOString()).toBe("2026-12-21T05:00:00.000Z"); // Sun midnight -> Mon 6am
  });
  it("Friday night runs into Saturday 6am", () => {
    expect(shiftEnd(at("2026-12-18T22:30:00Z")).toISOString()).toBe("2026-12-19T05:00:00.000Z");
  });
  it("Lagos clock", () => {
    expect(lagosTime(at("2026-12-21T08:00:00Z"))).toBe("9:00 AM");
  });
});
