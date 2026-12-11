import { percentOf, toNaira } from "@/flights/lib/money";
import { paxFareRule, type PaxFareRule } from "@/flights/lib/fareRules";
import type { FlightOffer } from "@/flights/features/results/model";
import type { Passengers } from "@/flights/features/search/model";

// Traveller totals. The adult fare comes from the existing TDIS quote code
// (see normalise.ts). Children and infants are priced with the airline's own
// published rule (lib/fareRules.ts); an airline that publishes none gets
// "on request" lines, which are left out of the total. No service charge or
// markup is added here. Whole naira, integers only. The UI, the quotation and
// the comparison graphic all read these numbers.

export type PaxType = "Adult" | "Child" | "Infant";

export interface PriceLine {
  leg: string;
  airline: string;
  type: PaxType;
  count: number;
  /** null = on request: the airline publishes no child/infant rule. */
  unit: number | null;
  amount: number | null;
  /** The airline's published rule this line was worked out with (children and infants only). */
  rule: PaxFareRule | null;
}

export interface PriceBreakdown {
  lines: PriceLine[];
  legSubtotals: { leg: string; amount: number }[];
  /** Adult fare across all legs (outbound + return). */
  perAdult: number;
  /** Sum of every priced line. Lines on request are not included. */
  total: number;
  passengers: number;
  /** Airlines whose published child/infant rule was applied. */
  rulesApplied: { airline: string; rule: PaxFareRule }[];
  /** Airlines whose child/infant prices are on request. */
  onRequest: string[];
}

export interface PricedLeg {
  label: string;
  offer: Pick<FlightOffer, "fare" | "airlineKey" | "airline">;
}

export function priceTrip(legs: PricedLeg[], pax: Passengers): PriceBreakdown {
  if (legs.length === 0) throw new Error("Nothing to price");
  for (const n of [pax.adults, pax.children, pax.infants]) {
    if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid passenger count: ${n}`);
  }
  if (pax.adults < 1) throw new Error("At least one adult is required");

  const lines: PriceLine[] = [];
  const legSubtotals: { leg: string; amount: number }[] = [];
  const rulesApplied = new Map<string, PaxFareRule>();
  const onRequest = new Set<string>();

  for (const { label, offer } of legs) {
    const adult = toNaira(offer.fare);
    if (adult <= 0) throw new Error(`Invalid fare: ${offer.fare}`);
    const rule = paxFareRule(offer.airlineKey);
    let subtotal = 0;
    const add = (type: PaxType, count: number, unit: number | null, lineRule: PaxFareRule | null) => {
      if (!count) return;
      const amount = unit == null ? null : count * unit;
      if (amount != null) subtotal += amount;
      lines.push({ leg: label, airline: offer.airline, type, count, unit, amount, rule: lineRule });
    };
    add("Adult", pax.adults, adult, null);
    add("Child", pax.children, rule ? percentOf(adult, rule.childPercent) : null, rule);
    add("Infant", pax.infants, rule ? percentOf(adult, rule.infantPercent) : null, rule);
    if (pax.children || pax.infants) {
      if (rule) rulesApplied.set(offer.airline, rule);
      else onRequest.add(offer.airline);
    }
    legSubtotals.push({ leg: label, amount: subtotal });
  }

  return {
    lines,
    legSubtotals,
    perAdult: legs.reduce((s, l) => s + toNaira(l.offer.fare), 0),
    total: legSubtotals.reduce((s, l) => s + l.amount, 0),
    passengers: pax.adults + pax.children + pax.infants,
    rulesApplied: [...rulesApplied].map(([airline, rule]) => ({ airline, rule })),
    onRequest: [...onRequest],
  };
}

/** Plain-language notes under a breakdown: which rule was used, and what is on request. */
export function pricingNotes(p: PriceBreakdown, company = "TDIS"): string[] {
  const notes: string[] = [];
  for (const { airline, rule } of p.rulesApplied) {
    notes.push(`Child and infant fares follow ${airline}'s published rule: ${rule.childPercent}% and ${rule.infantPercent}% of the adult fare, confirmed with the airline before ticketing.`);
  }
  if (p.onRequest.length) {
    notes.push(`${p.onRequest.join(" and ")} ${p.onRequest.length > 1 ? "don't" : "doesn't"} publish child and infant fares: ${company} confirms them before ticketing, and they are not in the total.`);
  }
  return notes;
}
