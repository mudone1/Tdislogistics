import { describe, expect, it } from "@jest/globals";
import { craneCabins, craneQuoteAirlines, craneQuoteText } from "../craneQuote";
import type { FlightOption } from "../../core/types";

const query = { origin: "ABV", destination: "LOS", date: "2026-12-24" };
const option = (airline: string, fare: number): FlightOption =>
  ({ airline, flightNumber: "X1", departureTime: "07:00", arrivalTime: "08:00", date: query.date, durationMinutes: 60, fare, currency: "NGN", seatStatus: null, raw: "",
    fareClasses: [{ name: "Economy", fare, currency: "NGN", soldOut: false, seatsLeft: 4, refundPolicy: null, baggage: null }] }) as FlightOption;
const leg = (options: FlightOption[], failedAirlines: { airline: string; error: string }[] = []) => ({ query, options, searchedAt: "", failedAirlines });

describe("Q crane replies", () => {
  it("the airline named, else all four", () => {
    expect(craneQuoteAirlines(["ARIK"])).toEqual(["ARIK"]);
    expect([...craneQuoteAirlines([])].sort()).toEqual(["AERO", "AIRPEACE", "ARIK", "IBOM"]);
    expect(craneQuoteAirlines(["UNITED"])).toHaveLength(4);
  });
  it("premium is business there", () => {
    expect(craneCabins("premium ABV LOS")).toEqual(["Premium Eco", "Business"]);
    expect(craneCabins("ABV LOS")).toEqual(["Economy"]);
  });
  it("prices, none, busy and failed are each said, never a link", () => {
    const all = leg([option("Air Peace", 122200)], [
      { airline: "ARIK", error: "The airline's portal is busy with another search" },
      { airline: "IBOM", error: "Ibom Air doesn't offer ABV to LOS in its search list." },
      { airline: "AERO", error: "Aero Contractors didn't accept the saved login." },
    ]);
    const { text, waiting } = craneQuoteText(["AIRPEACE", "AERO", "IBOM", "ARIK"], all, all);
    expect(waiting).toEqual(["ARIK"]);
    expect(text).toContain("*AIR PEACE*");
    expect(text).toContain("122,200 | 4 seats left");
    expect(text).toContain("Ibom Air doesn't fly ABV to LOS.");
    expect(text).not.toContain("No flight with seats");
    expect(craneQuoteText(["AIRPEACE"], leg([]), leg([])).text).toBe("No flight with seats that day: Air Peace.");
    expect(text).toContain("Couldn't check Aero Contractors");
    expect(text).toContain("Still waiting for Arik Air");
    expect(text).not.toContain("http");
  });
  it("a flight outside the asked time isn't called no flight", () => {
    const all = leg([option("Air Peace", 122200)]);
    expect(craneQuoteText(["AIRPEACE"], leg([]), all).text).toBe("");
  });
});
