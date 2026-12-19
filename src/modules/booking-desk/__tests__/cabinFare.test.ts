import { describe, it, expect } from "@jest/globals";
import { fareForCabin } from "../cabinFare";
import type { FareClassOption, FlightOption } from "@/modules/travel-assistant/core/types";

const fare = (name: string, amount: number, soldOut = false): FareClassOption => ({
  name, fare: amount, currency: "NGN", soldOut, seatsLeft: null, refundPolicy: null, baggage: null,
});
const flight = (fareClasses: FareClassOption[]): FlightOption => ({
  airline: "United", flightNumber: null, departureTime: "19:10", arrivalTime: null, date: "2026-12-16", durationMinutes: 80,
  fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "",
});

describe("booking desk fare in the asked cabin", () => {
  it("economy with seats: its cheapest price, no offer", () => {
    expect(fareForCabin(flight([fare("Economy Saver", 95000), fare("Economy Flex", 110000)]), "ECONOMY")).toEqual({ price: "₦95,000", offer: null });
  });
  it("ValueJet with only S class left (ValuePlus) still has economy (TDIS, 2026-12-19)", () => {
    const vk613 = flight([fare("ValueLite", 152500, true), fare("ValueSaver", 212500, true), fare("ValueXtra", 232500, true), fare("ValuePlus", 262500), fare("ValuePremium", 302500)]);
    expect(fareForCabin(vk613, "ECONOMY")).toEqual({ price: "₦262,500", offer: null });
    expect(fareForCabin(vk613, "PREMIUM")).toEqual({ price: "₦302,500", offer: null });
  });
  it("economy sold out: offers premium next, with its price", () => {
    expect(fareForCabin(flight([fare("Economy", 90000, true), fare("Premium Economy", 140000), fare("Business", 210000)]), "ECONOMY")).toEqual({
      price: null,
      offer: { cabin: "PREMIUM", name: "Premium", price: "₦140,000" },
    });
  });
  it("no premium either: offers business", () => {
    expect(fareForCabin(flight([fare("Economy", 90000, true), fare("Business", 210000)]), "ECONOMY").offer).toEqual({ cabin: "BUSINESS", name: "Business class", price: "₦210,000" });
  });
  it("first class is offered as first class", () => {
    expect(fareForCabin(flight([fare("FIRST CLASS", 260000)]), "ECONOMY").offer?.cabin).toBe("FIRST");
  });
  it("nothing with seats: no price, no offer, sold out", () => {
    expect(fareForCabin(flight([fare("Economy", 90000, true)]), "ECONOMY")).toEqual({ price: null, offer: null, soldOut: true });
  });
});
