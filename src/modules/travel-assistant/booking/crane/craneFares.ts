import type { CraneAirline } from "./cranePortals";

/**
 * The fare rows of a flight on the Crane agent portals (Air Peace, Aero, Ibom,
 * Arik), and which one the bot books (TDIS rules, 2026-12-22).
 *
 * Seen live that day (LOS-ABV, look only):
 *   Air Peace business  J 30KG 335,500 · C 30KG 287,800 · D 30KG closed
 *   Arik business       J 30KG (7 rows, 286,310 up) · C 30KG 276,786 · D 25KG 238,690
 *   Aero economy        K L M R Q O P N V, all 20KG (R is economy on Aero)
 * So business is told by the baggage (25 or 30 kg), not the class letter.
 */

export interface ClassRow {
  cls: string; // "T"
  basis: string; // "TOWDOM"
  seats: number; // 0 when closed ("C")
  price: number; // 116400
  priceText: string; // "116,400.00 NGN"
  baggageKg: number | null; // 20, 25, 30; null when the row doesn't say
}

/**
 * Air Peace, Ibom: "Class T Fare Basis TOWDOM Seat Availability 9 Baggage Allowance 20KG from 116,400.00 NGN"
 * Aero, Arik:      "Class K Ref. Code KOWDWE GAV 7 Baggage Allowance 20KG from 153,888.00 NGN"
 * A class can have several rows (codes) at different prices.
 */
export function parseClassRow(text: string): ClassRow | null {
  const t = text.replace(/\s+/g, " ");
  const m = /Class\s+([A-Z])\b.*?(?:Fare Basis|Ref\.? Code)\s+([A-Z0-9]+).*?(?:Seat Availability|GAV)\s+([0-9]+|[A-Z])\b.*?([\d,]+\.\d{2})\s*NGN/.exec(t);
  if (!m) return null;
  const seats = /^\d+$/.test(m[3]!) ? Number(m[3]) : 0;
  const kg = /Baggage Allowance\s*(\d+)\s*KG/i.exec(t)?.[1];
  return { cls: m[1]!, basis: m[2]!, seats, price: Number(m[4]!.replace(/,/g, "")), priceText: `${m[4]} NGN`, baggageKg: kg ? Number(kg) : null };
}

/** Letters business fares come under (TDIS: D, C, J, R, W), used only when a row gives no baggage. */
const BUSINESS_LETTERS = new Set(["J", "C", "D", "R", "W", "I", "Z"]);
/** Ibom's return list showed W, P and R above its economy Y...Q (2026-12-21). */
const IBOM_BUSINESS_LETTERS = new Set([...BUSINESS_LETTERS, "P"]);
export const businessLetters = (airline: CraneAirline) => (airline === "IBOM" ? IBOM_BUSINESS_LETTERS : BUSINESS_LETTERS);

/**
 * Business: 25 kg baggage or more; by the letter only when the row gives no
 * baggage. A flight abroad: always by the letter. Ibom's Accra-Lagos economy
 * (Y B M L K Q) carries 30 kg, and the bot took all of it for business (TDIS,
 * 2026-12-26).
 */
export function isBusinessRow(row: ClassRow, airline: CraneAirline, abroad = false): boolean {
  // Aero sells R as economy (its business is J, C, D: every booking of 22-26 Dec 2026).
  if (abroad) return businessLetters(airline).has(row.cls) && !(airline === "AERO" && row.cls === "R");
  return row.baggageKg != null ? row.baggageKg >= 25 : businessLetters(airline).has(row.cls);
}

export type FareCabin = "ECONOMY" | "BUSINESS" | "FIRST";

/** Business order (TDIS, 2026-12-22): 25 kg first, then 30 kg (cheapest first), then any other. */
const baggageTier = (kg: number | null) => (kg === 25 ? 0 : kg === 30 ? 1 : 2);

/**
 * The cabin's fares in the order the bot books them, one row per class (its
 * cheapest; the seats are the class's): economy cheapest first; business 25 kg,
 * then 30 kg, cheapest first within each. `onlyClass`: Future Fare's Y or J.
 * `abroad` (one end outside Nigeria): the letter tells the cabin, and both
 * cabins go cheapest first, whatever the baggage.
 */
export function cabinFares(rows: ClassRow[], cabin: FareCabin, airline: CraneAirline, onlyClass?: string | null, abroad = false): ClassRow[] {
  const business = cabin !== "ECONOMY";
  const inCabin = rows.filter((r) => (onlyClass ? r.cls === onlyClass : isBusinessRow(r, airline, abroad) === business));
  const byClass = new Map<string, ClassRow>();
  for (const r of inCabin) {
    const seen = byClass.get(r.cls);
    if (!seen || r.price < seen.price || (r.price === seen.price && r.seats > seen.seats)) byClass.set(r.cls, r);
  }
  const fares = [...byClass.values()];
  return business && !onlyClass && !abroad
    ? fares.sort((a, b) => baggageTier(a.baggageKg) - baggageTier(b.baggageKg) || a.price - b.price)
    : fares.sort((a, b) => a.price - b.price);
}

/** The fare a booking would take for one seat (open, first in the booking order), or null. */
export function firstOpenFare(rows: ClassRow[], cabin: FareCabin, airline: CraneAirline, onlyClass?: string | null, abroad = false): ClassRow | null {
  return cabinFares(rows, cabin, airline, onlyClass, abroad).find((r) => r.seats > 0) ?? null;
}
