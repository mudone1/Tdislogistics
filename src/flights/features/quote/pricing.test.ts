import { describe, expect, it } from "vitest";
import { priceTrip, pricingNotes } from "./pricing";
import { paxFareRule } from "@/flights/lib/fareRules";

// Air Peace publishes child 75% / infant 10%; Enugu Air publishes no figure.
const leg = (label: string, fare: number, airlineKey = "AIRPEACE", airline = "Air Peace") => ({ label, offer: { fare, airlineKey, airline } });
const enugu = (label: string, fare: number) => leg(label, fare, "ENUGU", "Enugu Air");
const pax = (adults: number, children = 0, infants = 0) => ({ adults, children, infants });

describe("published child and infant rules", () => {
  it("Air Peace, Ibom Air and Overland publish 75% / 10%; the others publish none", () => {
    for (const k of ["AIRPEACE", "IBOM", "OVERLAND"]) expect(paxFareRule(k)).toMatchObject({ childPercent: 75, infantPercent: 10 });
    for (const k of ["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET", "ARIK", "AERO", "TRAVELATAL"]) expect(paxFareRule(k)).toBeNull();
  });
});

describe("priceTrip", () => {
  it("1 adult one-way", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(1));
    expect(p.total).toBe(85000);
    expect(p.perAdult).toBe(85000);
    expect(p.lines).toEqual([{ leg: "Outbound", airline: "Air Peace", type: "Adult", count: 1, unit: 85000, amount: 85000, rule: null }]);
    expect(pricingNotes(p)).toEqual([]);
  });

  it("2 adults: individual price and correct total", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(2));
    expect(p.lines[0]).toMatchObject({ count: 2, unit: 85000, amount: 170000 });
    expect(p.total).toBe(170000);
  });

  it("airline with a published rule: child 75%, infant 10%", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(2, 1, 1));
    expect(p.lines.map((l) => [l.type, l.count, l.unit, l.amount])).toEqual([
      ["Adult", 2, 85000, 170000],
      ["Child", 1, 63750, 63750],
      ["Infant", 1, 8500, 8500],
    ]);
    expect(p.total).toBe(242250);
    expect(p.rulesApplied.map((r) => r.airline)).toEqual(["Air Peace"]);
    expect(p.onRequest).toEqual([]);
    expect(pricingNotes(p).join(" ")).toMatch(/Air Peace's published rule: 75% and 10%/);
  });

  it("airline with no published rule: children and infants on request, not in the total", () => {
    const p = priceTrip([enugu("Outbound", 85000)], pax(2, 1, 1));
    expect(p.lines.map((l) => [l.type, l.unit, l.amount])).toEqual([
      ["Adult", 85000, 170000],
      ["Child", null, null],
      ["Infant", null, null],
    ]);
    expect(p.total).toBe(170000);
    expect(p.onRequest).toEqual(["Enugu Air"]);
    expect(pricingNotes(p).join(" ")).toMatch(/Enugu Air doesn't publish child and infant fares/);
  });

  it("round trip on two airlines uses each airline's own rule", () => {
    const p = priceTrip([leg("Outbound", 68000), enugu("Return", 107000)], pax(2, 1));
    expect(p.legSubtotals).toEqual([{ leg: "Outbound", amount: 136000 + 51000 }, { leg: "Return", amount: 214000 }]);
    expect(p.total).toBe(401000);
    expect(p.perAdult).toBe(175000);
  });

  it("round trip × 3 adults", () => {
    expect(priceTrip([leg("Outbound", 91500), leg("Return", 88000)], pax(3)).total).toBe(538500);
  });

  it("adds no charges of its own", () => {
    const p = priceTrip([leg("Outbound", 100000)], pax(2));
    expect(p.total).toBe(200000);
    expect(p).not.toHaveProperty("serviceCharge");
  });

  it("percentages round to whole naira", () => {
    const p = priceTrip([leg("Outbound", 85555)], pax(1, 1, 1));
    expect(p.lines.map((l) => l.unit)).toEqual([85555, 64166, 8556]);
  });

  it("total always equals the sum of the priced lines", () => {
    for (const make of [leg, enugu]) for (let a = 1; a <= 5; a++) for (let c = 0; c <= 3; c++) for (let i = 0; i <= a; i++) {
      const p = priceTrip([make("Outbound", 73500), make("Return", 69000)], pax(a, c, i));
      expect(p.total).toBe(p.lines.reduce((s, l) => s + (l.amount ?? 0), 0));
      p.lines.forEach((l) => { if (l.amount != null) expect(l.amount).toBe(l.count * l.unit!); });
      expect(Number.isInteger(p.total)).toBe(true);
    }
  });

  it("rejects bad input", () => {
    expect(() => priceTrip([], pax(1))).toThrow();
    expect(() => priceTrip([leg("Outbound", 85000)], pax(0, 1))).toThrow(/adult/);
    expect(() => priceTrip([leg("Outbound", 0)], pax(1))).toThrow(/fare/);
  });
});
