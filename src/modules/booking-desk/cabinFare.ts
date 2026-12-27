import type { FlightOption } from "@/modules/travel-assistant/core/types";
import { shortCabinClass } from "@/modules/travel-assistant/formatting/formatFlightResults";

// Booking desk: the fare of a flight in the cabin a B request asks for, and
// when that cabin has no seats, the next cabin that does (TDIS, 2026-12-15:
// "No economy seats on the 7:10pm. Premium is available at ₦140,000, shall I
// proceed with Premium?").

export type DeskCabin = "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";
export interface CabinOffer {
  cabin: DeskCabin;
  name: string; // "Premium", "Business class", "First class"
  price: string; // "₦140,000"
  seatsLeft?: number | null; // when the airline shows it (TDIS, 2026-12-22: always said with an alternative)
}

const BUCKETS = ["Economy", "Premium Eco", "Business"] as const;
const BUCKET_OF: Record<DeskCabin, (typeof BUCKETS)[number]> = { ECONOMY: "Economy", PREMIUM: "Premium Eco", BUSINESS: "Business", FIRST: "Business" };
export const CABIN_NAMES: Record<DeskCabin, string> = { ECONOMY: "Economy", PREMIUM: "Premium", BUSINESS: "Business class", FIRST: "First class" };

export function naira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString("en-US")}`;
}

/** ₦ for naira; any other currency by its code ("USD 450"), e.g. a fare from Accra (TDIS, 2026-12-23). */
export function money(amount: number, currency?: string | null): string {
  const code = (currency ?? "NGN").toUpperCase();
  return code === "NGN" ? naira(amount) : `${code} ${Math.round(amount).toLocaleString("en-US")}`;
}

/** The cheapest bookable fare per cabin bucket on this flight. */
function cheapestByBucket(option: FlightOption): Map<string, { fare: number; name: string; seatsLeft: number | null }> {
  const out = new Map<string, { fare: number; name: string; seatsLeft: number | null }>();
  for (const c of option.fareClasses) {
    if (c.soldOut || c.fare == null) continue;
    const bucket = shortCabinClass(c.name);
    const seen = out.get(bucket);
    if (!seen || c.fare < seen.fare) out.set(bucket, { fare: c.fare, name: c.name, seatsLeft: c.seatsLeft ?? null });
  }
  return out;
}

/** Business and premium are the same thing to the customer here (TDIS, 2026-12-20); the booking takes the cheaper (VarsBookOnHold premiumFirst). */
// Air Peace, Aero, Ibom, Arik: Premium, Biz and Business are all business class (TDIS, 2026-12-22).
const PREMIUM_IS_BUSINESS = new Set(["UNITED", "UNITED_USF", "ENUGU", "AIRPEACE", "AERO", "IBOM", "ARIK"]);

// The portals that list every class: Future Fare takes only its own there.
const ONE_CLASS_PORTALS = new Set(["AIRPEACE", "AERO", "IBOM", "ARIK"]);

/**
 * price: the cheapest fare in the asked cabin, or null when it has no seats.
 * offer (only then): the next cabin up that has seats, else the nearest one
 * below, with its cheapest fare.
 */
export function fareForCabin(
  option: FlightOption,
  cabin: DeskCabin,
  airline?: string,
  onlyClass?: "Y" | "J" | null
): { price: string | null; offer: CabinOffer | null; soldOut?: boolean; seatsLeft?: number | null } {
  const naira = (amount: number) => money(amount, option.currency);
  // Future Fare: only that class's own fare ("Economy Y" / "Business J" from the portal).
  if (onlyClass) {
    const own = option.fareClasses.find((c) => c.name.endsWith(" " + onlyClass));
    if (own) return own.soldOut || own.fare == null ? { price: null, offer: null, seatsLeft: 0 } : { price: naira(own.fare), offer: null, seatsLeft: own.seatsLeft ?? null };
    // The portal's classes were read and that one isn't on this flight: no
    // seats, never another class's fare (2026-12-27).
    if (airline && ONE_CLASS_PORTALS.has(airline) && option.fareClasses.some((c) => c.seatsLeft != null)) return { price: null, offer: null, seatsLeft: 0 };
  }
  const byBucket = cheapestByBucket(option);
  // Fares listed, none bookable: the flight is sold out (no fares at all is
  // left alone: some searches don't give them).
  if (byBucket.size === 0 && option.fareClasses.length > 0) return { price: null, offer: null, soldOut: true };
  const asked = BUCKET_OF[cabin];
  const same = cabin !== "ECONOMY" && airline && PREMIUM_IS_BUSINESS.has(airline) ? (["Premium Eco", "Business"] as const) : [asked];
  const own = same.flatMap((b) => byBucket.get(b) ?? []).sort((a, b) => a.fare - b.fare);
  if (own.length > 0) return { price: naira(own[0]!.fare), offer: null, ...(own[0]!.seatsLeft != null ? { seatsLeft: own[0]!.seatsLeft } : {}) };
  const i = BUCKETS.indexOf(asked);
  const order = [...BUCKETS.slice(i + 1), ...BUCKETS.slice(0, i).reverse()];
  for (const bucket of order) {
    const hit = byBucket.get(bucket);
    if (!hit) continue;
    const offered: DeskCabin = bucket === "Economy" ? "ECONOMY" : bucket === "Premium Eco" ? "PREMIUM" : /first/i.test(hit.name) ? "FIRST" : "BUSINESS";
    return { price: null, offer: { cabin: offered, name: CABIN_NAMES[offered], price: naira(hit.fare), ...(hit.seatsLeft != null ? { seatsLeft: hit.seatsLeft } : {}) } };
  }
  return { price: null, offer: null };
}
