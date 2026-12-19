import { describe, it, expect } from "@jest/globals";
import { formatLeg, stopsLabel } from "../formatFlightResults";
import { cityOf } from "@/flights/lib/airports";
import { airPeaceStops } from "../../../../../connector-service/src/flybro/FlyBroSearch";
import type { FlightOption, FlightSearchResult } from "../../core/types";

const flight = (dep: string, seatStatus: string | null, minutes: number) =>
  ({
    airline: "Air Peace", flightNumber: null, departureTime: dep, arrivalTime: null, date: "2027-01-15", durationMinutes: minutes, fare: 100, currency: "NGN", seatStatus, raw: "",
    fareClasses: [{ name: "Economy", fare: 100, currency: "NGN", soldOut: false, seatsLeft: 2, refundPolicy: null, baggage: null }],
  }) as FlightOption;
const leg = (options: FlightOption[]) => ({ query: { origin: "LOS", destination: "LON", date: "2027-01-15" }, options, searchedAt: "" }) as FlightSearchResult;

// TDIS, 2026-12-20: international quotes say whether a flight is direct.
describe("stops on international quotes", () => {
  it("wording", () => {
    expect(stopsLabel("Non-stop", cityOf)).toBe("direct");
    expect(stopsLabel("Direct", cityOf)).toBe("direct");
    expect(stopsLabel("1 stop via ABV", cityOf)).toBe("via Abuja");
    expect(stopsLabel("2 stops via ADD, ALG", cityOf)).toBe("via Addis Ababa, Algiers");
    expect(stopsLabel("1 stop via XXQ", cityOf)).toBe("via XXQ");
    expect(stopsLabel("1 stop", cityOf)).toBe("1 stop");
    expect(stopsLabel("Sold out", cityOf)).toBeNull();
    expect(stopsLabel(null, cityOf)).toBeNull();
  });
  it("Air Peace: read from the flight numbers, the city only when known", () => {
    expect(airPeaceStops("P4-7578")).toBe("Direct");
    expect(airPeaceStops("P4-7128 - P4-7576")).toBe("1 stop via ABV");
    expect(airPeaceStops("P4-7443 - P4-7578")).toBe("1 stop via LOS");
    expect(airPeaceStops("P4-7100 - P4-7750")).toBe("1 stop");
    expect(airPeaceStops(null)).toBeNull();
  });
  it("after the price, before the seats; only when asked for", () => {
    const r = leg([flight("09:00", "Direct", 400), flight("09:00", "1 stop via ABV", 900)]);
    const shown = formatLeg(r, { stopCity: cityOf });
    expect(shown).toContain("09:00 AM @100 | direct | 2 seats left");
    expect(shown).toContain("09:00 AM @100 | via Abuja | 2 seats left");
    expect(formatLeg(r)).not.toMatch(/direct|via/);
  });
});
