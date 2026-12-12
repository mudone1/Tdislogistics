import { describe, it, expect } from "vitest";
import { groupQuoteRequest, isBareQuoteTrigger, isQuoteTrigger } from "./searchOnly";

describe("group quotes need Q", () => {
  it("Q at the start asks for a quote", () => {
    expect(isQuoteTrigger("Q Abuja to Lagos tomorrow")).toBe(true);
    expect(isQuoteTrigger("q: abv los 15 dec")).toBe(true);
    expect(groupQuoteRequest("Q Abuja to Lagos tomorrow", undefined, false)).toBe("Abuja to Lagos tomorrow");
  });
  it("a route without Q is left alone", () => {
    expect(groupQuoteRequest("Abuja to Lagos tomorrow", undefined, false)).toBeNull();
    expect(groupQuoteRequest("Quick one, Abuja to Lagos tomorrow", undefined, false)).toBeNull();
  });
  it("a bare Q replying to a message quotes that message", () => {
    expect(isBareQuoteTrigger("Q")).toBe(true);
    expect(isBareQuoteTrigger("q.")).toBe(true);
    expect(groupQuoteRequest("Q", "Abuja to Lagos 15 Dec", false)).toBe("Abuja to Lagos 15 Dec");
    expect(groupQuoteRequest("Q", "Q Abuja to Lagos 15 Dec", false)).toBe("Abuja to Lagos 15 Dec");
    expect(groupQuoteRequest("Q", undefined, false)).toBeNull();
  });
  it("tagging the bot still works", () => {
    expect(groupQuoteRequest("@tdisbot Abuja to Lagos tomorrow", undefined, true)).toBe("Abuja to Lagos tomorrow");
  });
});
