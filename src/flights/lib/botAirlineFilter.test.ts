import { describe, expect, it } from "vitest";
import { airlinesNamedIn } from "./airlines";
import { airlinesForChosen, airlinesToQuery, chosenWithoutFares, keepChosenAirlines } from "@/modules/travel-assistant/search/quoteSearch";
import type { FlightOption, FlightSearchResult } from "@/modules/travel-assistant/core/types";

const opt = (airline: string): FlightOption => ({
  airline, flightNumber: null, departureTime: "08:00", arrivalTime: null, date: "2026-12-15",
  durationMinutes: null, fare: 100000, currency: "NGN", seatStatus: null, fareClasses: [], raw: "",
});
const result = (...airlines: string[]): FlightSearchResult =>
  ({ origin: "LOS", destination: "ABV", date: "2026-12-15", options: airlines.map(opt) } as unknown as FlightSearchResult);

describe("WhatsApp / website bot: airlines the customer names", () => {
  it("reads the airline wherever it is in the message, one word or two", () => {
    expect(airlinesNamedIn("airpeace lagos to abuja 15 dec")).toEqual(["AIRPEACE"]);
    expect(airlinesNamedIn("lagos to abuja 15 dec airpeace")).toEqual(["AIRPEACE"]);
    expect(airlinesNamedIn("Air Peace and Ibom Air Lagos to Abuja")).toEqual(["AIRPEACE", "IBOM"]);
    expect(airlinesNamedIn("united lagos to abuja tomorrow")).toEqual(["UNITED"]);
    expect(airlinesNamedIn("Lagos to London, United Kingdom, 10 Jan")).toEqual([]);
    expect(airlinesNamedIn("Lagos to Abuja 15 Dec")).toEqual([]);
  });

  it("searches only the named airline on a domestic route", () => {
    const route = airlinesToQuery(null, "LOS", "ABV", true);
    expect(route).toContain("ENUGU");
    expect(airlinesForChosen(["AIRPEACE"], route)).toEqual(["AIRPEACE"]);
    expect(airlinesForChosen([], route)).toEqual([...route]);
    // An international airline does not fly Lagos to Abuja: nothing to search.
    expect(airlinesForChosen(["EMIRATES"], route)).toEqual([]);
  });

  it("uses the international search for a named airline on an international route", () => {
    const route = airlinesToQuery(null, "LOS", "LHR", true);
    expect(airlinesForChosen(["EMIRATES"], route)).toEqual(["GOOGLEFLIGHTS"]);
  });

  it("keeps only the named airline's fares and names one with none", () => {
    const all = result("Air Peace", "Enugu Air", "United Nigeria", "Emirates/flydubai");
    expect(keepChosenAirlines(all, ["AIRPEACE"]).options.map((o) => o.airline)).toEqual(["Air Peace"]);
    expect(keepChosenAirlines(all, ["EMIRATES"]).options.map((o) => o.airline)).toEqual(["Emirates/flydubai"]);
    expect(keepChosenAirlines(all, []).options).toHaveLength(4);
    expect(chosenWithoutFares(all, ["AIRPEACE", "IBOM"])).toEqual(["IBOM"]);
  });
});
