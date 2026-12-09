import { percentOf, toNaira } from "@/flights/lib/money";
import type { FlightOffer } from "@/flights/features/results/model";
import type { Passengers } from "@/flights/features/search/model";

// THE ONLY PLACE THE FLIGHT SEARCH CALCULATES MONEY. Whole naira, integers only.
// The UI, the quotation and the comparison graphic all read these numbers.

export interface PricingConfig {
  serviceChargePerPax: number;
  /** Child fare as % of adult fare. The airline searches return adult fares only. */
  childFarePercent: number;
  /** Infant fare as % of adult fare. */
  infantFarePercent: number;
}

export type PaxType = "Adult" | "Child" | "Infant";

export interface PriceLine {
  leg: string;
  type: PaxType;
  count: number;
  unit: number;
  amount: number;
  /** Not from the airline: worked out from the adult fare. */
  estimate: boolean;
}

export interface PriceBreakdown {
  lines: PriceLine[];
  legSubtotals: { leg: string; amount: number }[];
  /** Adult fare across all legs (outbound + return). */
  perAdult: number;
  serviceCharge: number;
  total: number;
  passengers: number;
  hasEstimates: boolean;
}

export interface PricedLeg {
  label: string;
  offer: Pick<FlightOffer, "fare">;
}

export function priceTrip(legs: PricedLeg[], pax: Passengers, config: PricingConfig): PriceBreakdown {
  if (legs.length === 0) throw new Error("Nothing to price");
  for (const n of [pax.adults, pax.children, pax.infants]) {
    if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid passenger count: ${n}`);
  }
  if (pax.adults < 1) throw new Error("At least one adult is required");

  const lines: PriceLine[] = [];
  const legSubtotals: { leg: string; amount: number }[] = [];
  for (const { label, offer } of legs) {
    const adult = toNaira(offer.fare);
    if (adult <= 0) throw new Error(`Invalid fare: ${offer.fare}`);
    const units: [PaxType, number, number, boolean][] = [
      ["Adult", pax.adults, adult, false],
      ["Child", pax.children, percentOf(adult, config.childFarePercent), true],
      ["Infant", pax.infants, percentOf(adult, config.infantFarePercent), true],
    ];
    let subtotal = 0;
    for (const [type, count, unit, estimate] of units) {
      if (!count) continue;
      const amount = count * unit;
      subtotal += amount;
      lines.push({ leg: label, type, count, unit, amount, estimate });
    }
    legSubtotals.push({ leg: label, amount: subtotal });
  }

  const passengers = pax.adults + pax.children + pax.infants;
  const serviceCharge = toNaira(config.serviceChargePerPax) * passengers;
  const fares = legSubtotals.reduce((s, l) => s + l.amount, 0);
  return {
    lines,
    legSubtotals,
    perAdult: legs.reduce((s, l) => s + toNaira(l.offer.fare), 0),
    serviceCharge,
    total: fares + serviceCharge,
    passengers,
    hasEstimates: lines.some((l) => l.estimate),
  };
}
