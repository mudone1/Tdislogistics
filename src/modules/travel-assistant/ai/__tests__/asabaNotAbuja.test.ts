import { describe, it, expect } from "@jest/globals";
import { airportNamedIn, correctAirportsFromText } from "../../parser/airportCheck";

describe("Asaba is ABB, not ABV (TDIS, 2026-12-17)", () => {
  it("the AI's Abuja is replaced when only Asaba is named", () => {
    const e = { origin: "LOS", destination: "ABV" };
    correctAirportsFromText(e, "Lagos Asaba 21st Dec return 27th");
    expect(e).toEqual({ origin: "LOS", destination: "ABB" });
  });
  it("left alone when Abuja is really named", () => {
    const e = { origin: "ABV", destination: "LOS" };
    correctAirportsFromText(e, "Abuja and Asaba to Lagos 21 Dec");
    expect(e.origin).toBe("ABV");
  });
  it("names and codes", () => {
    expect(airportNamedIn("ABB", "asaba to lagos")).toBe(true);
    expect(airportNamedIn("ABV", "asaba to lagos")).toBe(false);
    expect(airportNamedIn("ABV", "ABV-LOS")).toBe(true);
  });
});
