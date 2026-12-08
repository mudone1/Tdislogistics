import { describe, expect, it } from "vitest";
import { shareRows } from "./renderComparison";

describe("shareRows", () => {
  it("gives every leg what it needs when it fits", () => expect(shareRows([4, 3], 10)).toEqual([4, 3]));
  it("splits fairly when it doesn't", () => {
    const s = shareRows([6, 6], 9);
    expect(s.reduce((a, b) => a + b, 0)).toBe(9);
    expect(Math.abs(s[0]! - s[1]!)).toBeLessThanOrEqual(1);
  });
  it("never gives a leg zero rows", () => expect(Math.min(...shareRows([10, 1], 4))).toBeGreaterThanOrEqual(1));
});
