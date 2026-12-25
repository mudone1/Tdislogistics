import { describe, expect, it } from "@jest/globals";
import { readTimeLimit } from "../kiuTerminal";

describe("ValueJet's time limit, read from the terminal", () => {
  const now = new Date("2026-12-25T12:27:00Z");
  it("on the saved booking, and in the answer to 8X2300", () => {
    expect(readTimeLimit("2 VK223 M 30DEC WE PHCLOS HK1 1325 1435 TKT/TIME LIMIT 1 TX ABV 2300/25DEC-FRI CONTACTS 1-ABV", now)).toBe("25DEC26 23:00");
    expect(readTimeLimit("> TX ABV 2300/25DEC-FRI", now)).toBe("25DEC26 23:00");
  });
  it("January, seen in December, is next year's; none shown is null", () => {
    expect(readTimeLimit("TX ABV 0015/01JAN-FRI", now)).toBe("01JAN27 00:15");
    expect(readTimeLimit("CHECK ITIN/PAX", now)).toBeNull();
  });
});
