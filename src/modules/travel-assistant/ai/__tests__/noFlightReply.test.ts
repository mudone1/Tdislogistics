import { describe, expect, it } from "@jest/globals";
import { describeAllFailed, NO_FLIGHT_REPLY, SEARCH_FAILED_REPLY } from "../ConversationOrchestrator";

describe("no-flight reply never names a source", () => {
  it("international with no options: no flight, no airline list, no search service", () => {
    const reply = describeAllFailed(
      [
        { airline: "ENUGU", error: "Enugu Air doesn't fly from SAI (origins offered: ABV, LOS)" },
        { airline: "VALUEJET", error: "ValueJet doesn't fly SAI to LOS" },
      ],
      ["ENUGU", "VALUEJET", "GOOGLEFLIGHTS"]
    );
    expect(reply).toBe(NO_FLIGHT_REPLY);
    expect(reply).not.toMatch(/google|enugu|valuejet/i);
  });

  it("no flight that day: suggests the earliest next date", () => {
    const reply = describeAllFailed(
      [
        { airline: "UNITED", error: "No flight scheduled for 14 Dec on this route — the next available date is 18 Dec 2026" },
        { airline: "XEJET", error: "No flight scheduled for 14 Dec on this route — the next available date is 16 Dec 2026" },
        { airline: "RANO", error: "Rano Air doesn't fly from ABV" },
      ],
      ["UNITED", "XEJET", "RANO"]
    );
    expect(reply).toBe(`${NO_FLIGHT_REPLY}\nThe next available flight is on 16 Dec 2026.`);
  });

  it("every search failed: try again, no reasons", () => {
    expect(describeAllFailed([{ airline: "GOOGLEFLIGHTS", error: "Google Flights HTTP 429" }], ["ENUGU", "GOOGLEFLIGHTS"])).toBe(SEARCH_FAILED_REPLY);
    expect(describeAllFailed([{ airline: "UNITED", error: "timeout" }], ["UNITED"])).toBe(SEARCH_FAILED_REPLY);
  });
});
