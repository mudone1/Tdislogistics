// Child and infant fares, as the airlines themselves publish them.
// Airline searches return adult fares only, so a child's or infant's price is
// worked out from the adult fare with the airline's own published rule.
// Only airlines that publish a rule on their own site are listed; for every
// other airline the child and infant price is "on request" (confirmed by TDIS
// before ticketing), never a guess. Research and sources:
// docs/flights/03-child-and-infant-fares.md (9 December 2026).

export interface PaxFareRule {
  /** Child (2–11) fare as % of the adult fare. */
  childPercent: number;
  /** Infant (under 2, on an adult's lap) fare as % of the adult fare. */
  infantPercent: number;
  /** Where the airline publishes it. */
  source: string;
}

export const PUBLISHED_PAX_FARE_RULES: Readonly<Record<string, PaxFareRule>> = {
  AIRPEACE: { childPercent: 75, infantPercent: 10, source: "https://flyairpeace.com/terms-and-conditions/" },
  IBOM: { childPercent: 75, infantPercent: 10, source: "https://www.ibomair.com/travel-information/on-board/" },
  OVERLAND: { childPercent: 75, infantPercent: 10, source: "https://www.overlandairways.com/Travel-Information/FAQ" },
};

/** The airline's published child/infant rule, or null when it publishes none. */
export function paxFareRule(airlineKey: string): PaxFareRule | null {
  return PUBLISHED_PAX_FARE_RULES[airlineKey.toUpperCase()] ?? null;
}
