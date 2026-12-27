import { describe, it, expect } from "@jest/globals";
import { timeLimitAt, timeLimitLabel } from "../holdTimeLimit";

it("a stored Lagos time is read as Lagos time", () => {
  expect(timeLimitAt("21Dec26 10:53")?.toISOString()).toBe("2026-12-21T09:53:00.000Z");
});

// Sent with the hold picture (TDIS, 2026-12-25).
describe("the time limit as the group reads it (Lagos time)", () => {
  it.each([
    ["26Dec26 16:14", "Sat 26 Dec, 4:14 PM"], // United, Enugu Air, XeJet, Rano, Overland
    ["2026-12-25T23:30:00.000Z", "Sat 26 Dec, 12:30 AM"], // Air Peace, Aero, Ibom, Arik
    ["25DEC26 23:00", "Fri 25 Dec, 11:00 PM"], // ValueJet
    ["01Jan27 12:05", "Fri 1 Jan, 12:05 PM"],
    [null, null],
    ["soon", null],
  ])("%s", (stored, shown) => expect(timeLimitLabel(stored)).toBe(shown));
});
