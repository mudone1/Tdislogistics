import { describe, expect, it } from "vitest";
import { isOutOfCredit } from "./readFailure";

describe("isOutOfCredit", () => {
  it("knows the no-credit failure", () => {
    expect(isOutOfCredit("Document API returned HTTP 500 — Every AI provider failed (vision). Gemini: Gemini vision request failed (gemini-flash-latest: HTTP 402 Your prepayment credits are depleted.) || Mistral: Mistral vision request failed (mistral-small-latest: HTTP 402 You need a subscription to access this API.)")).toBe(true);
  });
  it("still reports every other failure", () => {
    for (const r of ["Every AI provider failed (vision). Gemini: timed out || Mistral: HTTP 503 busy", "the PDF could not be opened: bad file", "Document API returned HTTP 500", "connection timed out"]) expect(isOutOfCredit(r)).toBe(false);
  });
});
