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
  it("a fare in another currency keeps its code (TDIS, 2026-12-23)", () => {
    expect(fareForCabin({ ...flight([fare("Economy", 245)]), currency: "USD" }, "ECONOMY")).toEqual({ price: "USD 245", offer: null });
  });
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
  it("United and Enugu: business and premium are the same thing, at the cheaper price (TDIS, 2026-12-20)", () => {
    const eco = fare("Economy", 90000), premium = fare("Premium Economy", 140000), business = fare("Business", 210000);
    for (const airline of ["UNITED", "UNITED_USF", "ENUGU"]) {
      for (const asked of ["BUSINESS", "PREMIUM"] as const) {
        expect(fareForCabin(flight([eco, premium]), asked, airline)).toEqual({ price: "₦140,000", offer: null });
        expect(fareForCabin(flight([eco, { ...premium, soldOut: true }, business]), asked, airline)).toEqual({ price: "₦210,000", offer: null });
        expect(fareForCabin(flight([eco, premium, business]), asked, airline)).toEqual({ price: "₦140,000", offer: null });
        // Neither left: economy is still a question, never booked by itself.
        expect(fareForCabin(flight([eco, { ...business, soldOut: true }]), asked, airline)).toMatchObject({ price: null, offer: { cabin: "ECONOMY" } });
      }
      expect(fareForCabin(flight([{ ...eco, soldOut: true }, premium, business]), "ECONOMY", airline)).toMatchObject({ price: null, offer: { cabin: "PREMIUM" } });
    }
    expect(fareForCabin(flight([eco, premium]), "BUSINESS", "XEJET").price).toBeNull();
  });
  it("nothing with seats: no price, no offer, sold out", () => {
    expect(fareForCabin(flight([fare("Economy", 90000, true)]), "ECONOMY")).toEqual({ price: null, offer: null, soldOut: true });
  });
});

describe("seats left and Future Fare on the portal fares (TDIS, 2026-12-22)", () => {
  const opt = (classes: { name: string; fare: number | null; seatsLeft: number | null; soldOut?: boolean }[]) =>
    ({ fareClasses: classes.map((c) => ({ currency: "NGN", refundPolicy: null, baggage: null, soldOut: false, ...c })) }) as never;
  it("the asked cabin's fare with its seats; Y only for Future Fare", async () => {
    const { fareForCabin } = await import("../cabinFare");
    const o = opt([{ name: "Economy", fare: 122100, seatsLeft: 2 }, { name: "Economy Y", fare: 252200, seatsLeft: 9 }]);
    expect(fareForCabin(o, "ECONOMY", "AIRPEACE")).toEqual({ price: "₦122,100", offer: null, seatsLeft: 2 });
    expect(fareForCabin(o, "ECONOMY", "AIRPEACE", "Y")).toEqual({ price: "₦252,200", offer: null, seatsLeft: 9 });
    expect(fareForCabin(opt([{ name: "Economy", fare: null, seatsLeft: 0, soldOut: true }, { name: "Business", fare: 300000, seatsLeft: 4 }]), "ECONOMY", "ARIK").offer).toMatchObject({ seatsLeft: 4 });
  });
});
