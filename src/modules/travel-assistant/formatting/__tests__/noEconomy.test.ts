import { describe, it, expect } from "@jest/globals";
import { filterResultByCabinsWithFallback, formatLeg } from "../formatFlightResults";
import type { FareClassOption, FlightOption, FlightSearchResult } from "../../core/types";

const fare = (name: string, amount: number, soldOut = false): FareClassOption => ({
  name, fare: amount, currency: "NGN", soldOut, seatsLeft: null, refundPolicy: null, baggage: null,
});
const flight = (airline: string, dep: string, fareClasses: FareClassOption[]): FlightOption => ({
  airline, flightNumber: null, departureTime: dep, arrivalTime: null, date: "2026-12-16", durationMinutes: 90,
  fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "",
});
const leg = (options: FlightOption[]): FlightSearchResult => ({
  query: { origin: "LOS", destination: "ABV", date: "2026-12-16" } as FlightSearchResult["query"],
  options,
  searchedAt: "2026-12-10T00:00:00Z",
});

describe("quotes when the asked cabin is sold out on an airline", () => {
  const result = leg([
    flight("ValueJet", "07:10", [fare("Economy", 98000)]),
    flight("United", "08:00", [fare("Economy", 90000, true), fare("Premium Economy", 140000), fare("Business", 210000)]),
    flight("XeJet", "09:00", [fare("Economy", 90000, true)]),
  ]);

  it("keeps the other cabins of an airline with no economy, marked", () => {
    const out = filterResultByCabinsWithFallback(result, ["Economy"]);
    expect(out.options.map((o) => [o.airline, o.cabinFallback ?? null])).toEqual([
      ["ValueJet", null],
      ["United", "Economy"],
    ]);
  });

  it('says "No economy" and lists the other classes with prices', () => {
    const text = formatLeg(filterResultByCabinsWithFallback(result, ["Economy"]), { boldAirlineNames: true });
    expect(text).toContain("*UNITED*\n\nNo economy. Other classes available:\nPremium Economy | 08:00 AM @140,000\nBusiness | 08:00 AM @210,000");
    expect(text).toContain("*VALUEJET*\n\n07:10 AM @98,000");
    expect(text).not.toContain("XEJET");
  });
});
