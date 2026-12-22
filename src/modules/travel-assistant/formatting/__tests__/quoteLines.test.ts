import { describe, it, expect } from "@jest/globals";
import { formatLeg } from "../formatFlightResults";
import type { FareClassOption, FlightOption, FlightSearchResult } from "../../core/types";

const fare = (name: string, amount: number, seatsLeft: number | null = null, soldOut = false): FareClassOption => ({
  name, fare: amount, currency: "NGN", soldOut, seatsLeft, refundPolicy: null, baggage: null,
});
const flight = (dep: string, arr: string | null, fareClasses: FareClassOption[], airline = "United Nigeria"): FlightOption => ({
  airline, flightNumber: null, departureTime: dep, arrivalTime: arr, date: "2026-12-16", durationMinutes: 90,
  fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "",
});
const leg = (options: FlightOption[]): FlightSearchResult => ({
  query: { origin: "LOS", destination: "ABV", date: "2026-12-16" } as FlightSearchResult["query"],
  options,
  searchedAt: "2026-12-10T00:00:00Z",
});
const lines = (r: FlightSearchResult) => formatLeg(r, { boldAirlineNames: true }).split("\n").filter((l) => / @\d/.test(l));

describe("quote lines", () => {
  it("economy: departure time and price only, no cabin name", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 12)], "Overland")]))).toEqual(["08:30 AM @145,000"]);
  });

  it("Air Peace, Aero, Ibom and Arik: the seats left always (TDIS, 2026-12-22)", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 9)], "Arik Air")]))).toEqual(["08:30 AM @145,000 | 9 seats left"]);
  });

  it("United, Enugu, XeJet, ValueJet and Rano too (TDIS, 2026-12-22)", () => {
    for (const airline of ["United Nigeria", "Enugu Air", "XeJet", "ValueJet", "Rano Air"]) {
      expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 12)], airline)]))).toEqual(["08:30 AM @145,000 | 12 seats left"]);
    }
  });

  it("other airlines: seats shown only when fewer than 5", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 3)])]))).toEqual(["08:30 AM @145,000 | 3 seats left"]);
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 1)])]))).toEqual(["08:30 AM @145,000 | 1 seat left"]);
    expect(lines(leg([flight("08:30", "10:00", [fare("Economy", 145000, 5)], "Overland")]))).toEqual(["08:30 AM @145,000"]);
  });

  it("no seat count when the airline gives none", () => {
    expect(lines(leg([flight("13:50", "15:05", [fare("Economy", 114716, null)])]))).toEqual(["01:50 PM @114,716"]);
  });

  it("business is named", () => {
    expect(lines(leg([flight("08:30", "10:00", [fare("Business", 280000)])]))).toEqual(["Business | 08:30 AM @280,000"]);
  });

  it("arrival time is never shown", () => {
    expect(lines(leg([flight("18:00", null, [fare("Economy", 122100)])]))).toEqual(["06:00 PM @122,100"]);
  });

  it("cheapest available fare, no 'then' price", () => {
    const f = flight("16:00", "17:15", [fare("ValueLite", 121000, 0, true), fare("ValueSaver", 181000, 2), fare("ValueXtra", 200999, 9)], "ValueJet");
    expect(lines(leg([f]))).toEqual(["04:00 PM @181,000 | 2 seats left"]);
  });
  it("whole naira only", () => {
    expect(lines(leg([flight("13:00", null, [fare("Economy", 186000.01)])]))).toEqual(["01:00 PM @186,000"]);
  });
  it("the same line twice is shown once", () => {
    const a = flight("16:00", "17:10", [fare("Economy", 146000)], "United Nigeria");
    expect(lines(leg([a, { ...a }]))).toEqual(["04:00 PM @146,000"]);
  });
  it("two flights at the same time: the longer one is marked +1", () => {
    const direct = { ...flight("16:00", "17:15", [fare("Economy", 200999, 2)], "ValueJet"), durationMinutes: 75 };
    const longer = { ...flight("16:00", "18:15", [fare("Economy", 150999, 1)], "ValueJet"), durationMinutes: 135 };
    expect(lines(leg([longer, direct]))).toEqual(["04:00 PM +1 @150,999 | 1 seat left", "04:00 PM @200,999 | 2 seats left"]);
  });
});
