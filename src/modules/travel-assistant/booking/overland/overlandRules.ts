import { siteCode } from "../../search/overland/overlandSite";

// Overland's booking rules that need no browser (TDIS, 2026-12-24).

export interface OverlandPassenger {
  type: "ADULT" | "CHILD" | "INFANT";
  title: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string; // YYYY-MM-DD, asked of every passenger
}

export interface OverlandBooking {
  origin: string;
  destination: string;
  date: string; // YYYY-MM-DD
  time: string | null; // "HH:MM"
  returnDate: string | null;
  returnTime: string | null;
  cabin: string; // ECONOMY / PREMIUM / BUSINESS / FIRST
  returnCabin: string | null;
  passengers: OverlandPassenger[]; // adults first, then children, then infants
  phone: string;
  email: string;
}

export interface SeenFlight {
  departureTime: string; // "11:35"
  number: string; // "OF1199"
  fares: { name: string; price: number; id: string }[]; // open ones only
}

export function resultsUrl(b: Pick<OverlandBooking, "origin" | "destination" | "date" | "returnDate" | "passengers">): string {
  const n = (t: string) => b.passengers.filter((p) => p.type === t).length;
  return `https://www.overlandairways.com/flight-results/${siteCode(b.origin)}-${siteCode(b.destination)}/${b.date}/${b.returnDate ?? "NA"}/${n("ADULT")}/${n("CHILD")}/${n("INFANT")}`;
}

export const parsePrice = (text: string): number | null => {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(text);
  return m ? Number(m[0].replace(/,/g, "")) : null;
};

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const pad = (t: string) => (t.length === 4 ? `0${t}` : t);

/** The flight asked for: within the same half hour; with no time given, the day's only flight. */
export function pickFlight(flights: SeenFlight[], time: string | null): SeenFlight | null {
  if (!time) return flights.length === 1 ? flights[0]! : null;
  const near = flights
    .map((f) => ({ f, gap: Math.abs(minutes(pad(f.departureTime)) - minutes(pad(time))) }))
    .filter((x) => x.gap <= 30)
    .sort((a, b) => a.gap - b.gap);
  return near[0]?.f ?? null;
}

/** The cheapest open fare of the asked cabin (Overland sells Economy and Premium only). */
export function cheapestFare(flight: SeenFlight, cabin: string): SeenFlight["fares"][number] | null {
  const premium = cabin !== "ECONOMY";
  return flight.fares.filter((f) => /premium|business/i.test(f.name) === premium).sort((a, b) => a.price - b.price)[0] ?? null;
}

const TITLES: Record<string, string> = { mr: "Mr.", mstr: "Mr.", master: "Mr.", mrs: "Mrs.", ms: "Ms.", miss: "Miss." };
export function siteTitle(title: string): string | null {
  return TITLES[title.trim().replace(/\.$/, "").toLowerCase()] ?? null;
}

/** "+2348012345678" / "08012345678" → "8012345678" (the +234 is on the form already). Null: not a Nigerian number. */
export function localPhone(phone: string): string | null {
  const d = phone.replace(/\D/g, "").replace(/^(?:00)?234/, "").replace(/^0/, "");
  return /^\d{10}$/.test(d) ? d : null;
}

/** "Booking will be held until 24/12/2026 9:06 (West Africa Time)" → "24Dec26 09:06", as the other airlines store it. */
export function holdUntil(text: string): string | null {
  const m = /held until\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/i.exec(text);
  if (!m) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return month ? `${m[1]!.padStart(2, "0")}${month}${m[3]!.slice(2)} ${m[4]!.padStart(2, "0")}:${m[5]}` : null;
}

/** The one payment line that may be ticked: the free hold, and nothing that pays. */
export function isHoldOption(label: string): boolean {
  return /booking will be held until/i.test(label) && !/deposit|paystack|interswitch|pay with|surcharge|card/i.test(label);
}

/** The booking page's own facts. */
export function readBookingPage(text: string): { ref: string | null; status: string | null; total: number | null } {
  const t = text.replace(/\s+/g, " ");
  return {
    ref: /Booking ref:?\s*([A-Z0-9]{5,10})\b/i.exec(t)?.[1]?.toUpperCase() ?? null,
    status: /Booking Status:?\s*([A-Za-z]+)/i.exec(t)?.[1] ?? null,
    total: parsePrice(/Remaining amount\s*\D{0,8}([\d,]+(?:\.\d+)?)/i.exec(t)?.[1] ?? /\bTotal(?: due)?:?\s*\D{0,8}([\d,]+(?:\.\d+)?)/i.exec(t)?.[1] ?? ""),
  };
}

// ─── answers the bot turns into a question for the group ─────────────────

export interface FlightChoices {
  leg: "outbound" | "return";
  asked: string | null;
  flights: { departureTime: string; price: string | null }[];
}

export const CHOOSE_TAG = "OVERLAND_CHOOSE ";
export const NONE_TAG = "OVERLAND_NONE ";
