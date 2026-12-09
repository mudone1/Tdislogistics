import { describe, expect, it } from "vitest";
import type { FlightOption } from "@/modules/travel-assistant/core/types";
import { normaliseFlightOption, parseStops, stripExcess } from "./normalise";
import { cheapestPerAirline, sortOffers } from "./model";

const ctx = { airlineKey: "ENUGU", origin: "ABV", destination: "LOS", date: "2026-12-12", provider: "connector" };
const fc = (name: string, fare: number | null, extra: Partial<FlightOption["fareClasses"][number]> = {}) => ({
  name, fare, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null, ...extra,
});
const option = (fareClasses: FlightOption["fareClasses"], extra: Partial<FlightOption> = {}): FlightOption => ({
  airline: "Enugu Air", flightNumber: "EA 201", departureTime: "07:30", arrivalTime: "08:45", date: "2026-12-12",
  durationMinutes: null, fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "", ...extra,
});

describe("normaliseFlightOption (same fare rule as the bot)", () => {
  it("one offer per cabin, priced at the cheapest available class", () => {
    const offers = normaliseFlightOption(
      option([fc("Economy Saver", 95000), fc("Economy Promo", 82000), fc("Business Flex", 210000), fc("Economy Flex", 120000)]),
      ctx
    );
    expect(offers.map((o) => [o.cabin, o.fare, o.fareClass])).toEqual([
      ["Economy", 82000, "Economy Promo"],
      ["Business", 210000, "Business Flex"],
    ]);
  });
  it("skips sold-out and unpriced classes", () => {
    const offers = normaliseFlightOption(option([fc("Economy Promo", 70000, { soldOut: true }), fc("Economy Saver", null), fc("Economy Flex", 99000)]), ctx);
    expect(offers.map((o) => o.fare)).toEqual([99000]);
  });
  it("a fully sold-out departure produces nothing", () => {
    expect(normaliseFlightOption(option([fc("Economy Promo", 70000, { soldOut: true })]), ctx)).toEqual([]);
  });
  it("shows the next fare up when only 1–2 seats are left", () => {
    const [o] = normaliseFlightOption(option([fc("Economy Promo", 80000, { seatsLeft: 2 }), fc("Economy Saver", 90000), fc("Business", 200000)]), ctx);
    expect(o).toMatchObject({ fare: 80000, seatsLeft: 2, nextFare: 90000 });
  });
  it("works out the duration from the times when missing", () => {
    expect(normaliseFlightOption(option([fc("Economy", 1)]), ctx)[0]!.durationMinutes).toBe(75);
    expect(normaliseFlightOption(option([fc("Economy", 1)], { departureTime: "23:30", arrivalTime: "00:40" }), ctx)[0]!.durationMinutes).toBe(70);
  });
  it("first class counts as Business, ValuePlus as Premium", () => {
    const offers = normaliseFlightOption(option([fc("FIRST CLASS", 260501), fc("ValuePlus", 150000)]), ctx);
    expect(offers.map((o) => o.cabin)).toEqual(["Premium Eco", "Business"]);
  });
  it("drops departures without a clock time", () => {
    expect(normaliseFlightOption(option([fc("Economy", 1)], { departureTime: "" }), ctx)).toEqual([]);
  });
});

describe("helpers", () => {
  it("parseStops", () => {
    expect(parseStops("Non-stop")).toEqual({ stops: 0, via: null });
    expect(parseStops("1 stop via ADD")).toEqual({ stops: 1, via: "ADD" });
    expect(parseStops("2 stops")).toEqual({ stops: 2, via: null });
    expect(parseStops(null)).toEqual({ stops: null, via: null });
  });
  it("stripExcess", () => {
    expect(stripExcess("20kg Checked | 6kg Cabin | Excess: N1,000/kg")).toBe("20kg Checked · 6kg Cabin");
    expect(stripExcess("Excess: N1,000/kg")).toBeNull();
  });
  it("sorting and cheapest per airline", () => {
    const mk = (airline: string, fare: number, departure: string, durationMinutes: number) =>
      ({ ...normaliseFlightOption(option([fc("Economy", fare)], { airline, departureTime: departure }), ctx)[0]!, durationMinutes });
    const list = [mk("A", 90000, "09:00", 80), mk("B", 70000, "12:00", 70), mk("A", 60000, "15:00", 90)];
    expect(sortOffers(list, "cheapest").map((o) => o.fare)).toEqual([60000, 70000, 90000]);
    expect(sortOffers(list, "earliest").map((o) => o.departure)).toEqual(["09:00", "12:00", "15:00"]);
    expect(sortOffers(list, "fastest").map((o) => o.durationMinutes)).toEqual([70, 80, 90]);
    expect(cheapestPerAirline(list).map((o) => [o.airline, o.fare])).toEqual([["A", 60000], ["B", 70000]]);
  });
});
