import { describe, expect, it } from "vitest";
import { priceTrip, type PricingConfig } from "./pricing";

const cfg: PricingConfig = { serviceChargePerPax: 0, childFarePercent: 100, infantFarePercent: 10 };
const leg = (label: string, fare: number) => ({ label, offer: { fare } });
const pax = (adults: number, children = 0, infants = 0) => ({ adults, children, infants });

describe("priceTrip", () => {
  it("1 adult one-way", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(1), cfg);
    expect(p.total).toBe(85000);
    expect(p.perAdult).toBe(85000);
    expect(p.lines).toEqual([{ leg: "Outbound", type: "Adult", count: 1, unit: 85000, amount: 85000, estimate: false }]);
    expect(p.hasEstimates).toBe(false);
  });

  it("2 adults: individual price and correct total", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(2), cfg);
    expect(p.lines[0]).toMatchObject({ count: 2, unit: 85000, amount: 170000 });
    expect(p.total).toBe(170000);
  });

  it("2 adults + 1 child + 1 infant", () => {
    const p = priceTrip([leg("Outbound", 85000)], pax(2, 1, 1), cfg);
    expect(p.lines.map((l) => [l.type, l.count, l.unit, l.amount])).toEqual([
      ["Adult", 2, 85000, 170000],
      ["Child", 1, 85000, 85000],
      ["Infant", 1, 8500, 8500],
    ]);
    expect(p.total).toBe(263500);
    expect(p.hasEstimates).toBe(true);
  });

  it("round trip, 2 adults + 1 child (the prototype check)", () => {
    const p = priceTrip([leg("Outbound", 68000), leg("Return", 107000)], pax(2, 1), cfg);
    expect(p.total).toBe(525000);
    expect(p.perAdult).toBe(175000);
    expect(p.legSubtotals).toEqual([{ leg: "Outbound", amount: 204000 }, { leg: "Return", amount: 321000 }]);
  });

  it("round trip × 3 adults", () => {
    expect(priceTrip([leg("Outbound", 91500), leg("Return", 88000)], pax(3), cfg).total).toBe(538500);
  });

  it("service charge per passenger", () => {
    const p = priceTrip([leg("Outbound", 100000)], pax(2, 1), { ...cfg, serviceChargePerPax: 5000 });
    expect(p.serviceCharge).toBe(15000);
    expect(p.total).toBe(315000);
  });

  it("child and infant percentages round to whole naira", () => {
    const p = priceTrip([leg("Outbound", 85555)], pax(1, 1, 1), { ...cfg, childFarePercent: 75, infantFarePercent: 10 });
    expect(p.lines.map((l) => l.unit)).toEqual([85555, 64166, 8556]);
    expect(p.total).toBe(85555 + 64166 + 8556);
  });

  it("total always equals the sum of the lines plus charges", () => {
    for (let a = 1; a <= 5; a++) for (let c = 0; c <= 3; c++) for (let i = 0; i <= a; i++) {
      const p = priceTrip([leg("Outbound", 73500), leg("Return", 69000)], pax(a, c, i), { ...cfg, serviceChargePerPax: 2500 });
      expect(p.total).toBe(p.lines.reduce((s, l) => s + l.amount, 0) + p.serviceCharge);
      p.lines.forEach((l) => expect(l.amount).toBe(l.count * l.unit));
      expect(Number.isInteger(p.total)).toBe(true);
    }
  });

  it("rejects bad input", () => {
    expect(() => priceTrip([], pax(1), cfg)).toThrow();
    expect(() => priceTrip([leg("Outbound", 0)], pax(1), cfg)).toThrow();
    expect(() => priceTrip([leg("Outbound", 1000)], pax(0, 1), cfg)).toThrow();
    expect(() => priceTrip([leg("Outbound", 1000)], pax(1.5), cfg)).toThrow();
  });
});
