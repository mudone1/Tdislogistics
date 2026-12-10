import { describe, it, expect } from "@jest/globals";
import { formatLeg } from "../formatFlightResults";
import type { FareClassOption, FlightOption, FlightSearchResult } from "../../core/types";

const fare = (name: string, amount: number, seatsLeft: number | null = null, soldOut = false): FareClassOption => ({
  name, fare: amount, currency: "NGN", soldOut, seatsLeft, refundPolicy: null, baggage: null,
});
const flight = (dep: string, arr: string | null, fareClasses: FareClassOption[], airline = "Air Peace"): FlightOption => ({
  airline, flightNumber: null, departureTime: dep, arrivalTime: arr, date: "2026-12-16", durationMinutes: 90,
  fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "",
});
const leg = (options: FlightOption[]): FlightSearchResult => ({
  query: { origin: "LOS", destination: "ABV", date: "2026-12-16" } as FlightSearchResult["query"],
  options,
  searchedAt: "2026-12-10T00:00:00Z",
});
const lines = (r: FlightSearchResult) => formatLeg(r, { boldAirlineNames: true }).split("\n").filter((l) => /₦/.test(l));

describe("quote lines", () => {
  it("economy: times and price only, no cabin name", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 12)])]))).toEqual(["08:30 AM – 10:00 AM | ₦145,000"]);
  });

  it("seats shown only when fewer than 5", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 3)])]))).toEqual(["08:30 AM – 10:00 AM | ₦145,000 | 3 seats left"]);
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 1)])]))).toEqual(["08:30 AM – 10:00 AM | ₦145,000 | 1 seat left"]);
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 5)])]))).toEqual(["08:30 AM – 10:00 AM | ₦145,000"]);
  });

  it("no seat count when the airline gives none", () => {
    expect(lines(leg([flight("13:50", "15:05", [fare("Economy", 114716, null)])]))).toEqual(["01:50 PM – 03:05 PM | ₦114,716"]);
  });

  it("business is named", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Business", 280000)])]))).toEqual(["Business | 08:30 AM – 10:00 AM | ₦280,000"]);
  });

  it("no arrival time: departure only", () => {
    expect(lines(leg([flight("18:00", null, [fare("Economy", 122100)])]))).toEqual(["06:00 PM | ₦122,100"]);
  });

  it("cheapest available fare, no 'then' price", () => {
    const f = flight("16:00", "17:15", [fare("ValueLite", 121000, 0, true), fare("ValueSaver", 181000, 2), fare("ValueXtra", 200999, 9)], "ValueJet");
    expect(lines(leg([f]))).toEqual(["04:00 PM – 05:15 PM | ₦181,000 | 2 seats left"]);
  });
});
