import type { FlightOption, FareClassOption, FlightSearchResult } from "../core/types";
import { cabinLabel } from "./cabinFonts";

const NAIRA = "₦";
const SEPARATOR = "-----------------------";

// Shared by both the LLM-backed orchestrator and the legacy deterministic
// fallback, so quote formatting stays identical regardless of which path
// answered the request. Deliberately compact/WhatsApp-friendly — most
// responses get copied straight into a WhatsApp chat, so this omits flight
// numbers, durations, and fare-class detail beyond a short cabin label.
export interface FormatLegOptions {
  // WhatsApp search-only bot: airline names in capitals and bold (*NAME*).
  boldAirlineNames?: boolean;
  // International quotes: "direct" or "via Abuja" after the price (TDIS, 2026-12-20).
  // Given the airport-to-city lookup: the connector service loads this file
  // too and doesn't have the website's airport list, so it isn't imported here.
  stopCity?: (code: string) => string;
  // The cabins asked for ("Q all": every one). With more than one, economy is
  // named too, so the customer sees which price is which (TDIS, 2026-12-30).
  cabins?: CabinBucket[];
}

// Connecting cities the flight search's own airport list doesn't have.
const HUB_CITIES: Record<string, string> = {
  ALG: "Algiers", ABJ: "Abidjan", LFW: "Lome", COO: "Cotonou", DLA: "Douala", NSI: "Yaounde", LBV: "Libreville", DKR: "Dakar",
  BRU: "Brussels", LIS: "Lisbon", ZRH: "Zurich", MUC: "Munich", FCO: "Rome", VIE: "Vienna", SAW: "Istanbul", RUH: "Riyadh", BEY: "Beirut",
};

// "direct", "via Addis Ababa, Abu Dhabi", "1 stop"; null when not known.
export function stopsLabel(seatStatus: string | null, cityOf: (code: string) => string): string | null {
  if (!seatStatus) return null;
  if (/^(?:non-?stop|direct)$/i.test(seatStatus.trim())) return "direct";
  const m = /^(\d+ stops?)(?: via (.+))?$/i.exec(seatStatus.trim());
  if (!m) return null;
  if (!m[2]) return m[1];
  return `via ${m[2].split(",").map((c) => c.trim()).map((c) => HUB_CITIES[c] ?? cityOf(c)).join(", ")}`;
}

export function formatLeg(result: FlightSearchResult, options: FormatLegOptions = {}): string {
  if (result.options.length === 0) {
    return `No flights found ${result.query.origin} → ${result.query.destination} on ${result.query.date}.`;
  }

  // Not told what was asked: one flight with economy and another cabin says it.
  const nameEconomy = options.cabins
    ? options.cabins.length > 1
    : result.options.some((o) => {
        const buckets = cabinBucketsForFlight(o).map((b) => b.bucket);
        return buckets.length > 1 && buckets.includes("Economy");
      });

  const byAirline = new Map<string, FlightOption[]>();
  for (const o of result.options) {
    if (!byAirline.has(o.airline)) byAirline.set(o.airline, []);
    byAirline.get(o.airline)!.push(o);
  }

  // Cheapest airline first — the group most likely to be the best deal
  // leads, rather than an arbitrary/API-response order. Sorting only
  // counts genuinely available fares (see cheapestOf), so an airline whose
  // only options are sold out never outranks one with real availability.
  const groups = Array.from(byAirline.entries()).sort((a, b) => cheapestOf(a[1]) - cheapestOf(b[1]));

  return groups
    .map(([airline, opts]) => {
      const sorted = [...opts].sort((a, b) => a.departureTime.localeCompare(b.departureTime));
      // A departure with every fare class sold out contributes no line at
      // all (see formatCabinLines) — if that leaves the whole airline with
      // nothing to show, say so explicitly instead of an empty section.
      const lines = [...new Set(sorted.flatMap((o) => formatCabinLines(o, isLongerSameTime(o, sorted), options.stopCity, nameEconomy)))]; // same time and price twice (airline lists the flight twice): once
      const body = lines.length > 0 ? lines.join("\n") : "No flights available for this route.";
      // The asked cabin has no seats on this airline: say so, then its other cabins.
      const fallback = opts.every((o) => o.cabinFallback) ? opts[0].cabinFallback : undefined;
      if (fallback && lines.length > 0) {
        const heading = options.boldAirlineNames ? `*${airline.toUpperCase()}*` : airline;
        return `${heading}\n\nNo ${fallback.toLowerCase()}. Other classes available:\n${body}`;
      }

      const heading = options.boldAirlineNames ? `*${airline.toUpperCase()}*` : airline;
      return `${heading}\n\n${body}`;
    })
    .join(`\n\n${SEPARATOR}\n\n`);
}

export function formatRouteHeader(origin: string, destination: string, date: string): string {
  return `Flights ${origin} → ${destination} on ${date}`;
}

// One flight's worth of the same compact style, for the card view's
// per-card Copy button — a single flight quote rather than the whole
// result set.
export function formatSingleFlight(option: FlightOption, origin: string, destination: string, date: string): string {
  const time = formatTime12h(option.departureTime);
  const priceLine =
    option.fare != null
      ? `${time} @ ${formatNaira(option.fare)} - ${shortCabinClass(cheapestFareClassName(option))}`
      : `${time} @ ${option.seatStatus ?? "unavailable"}`;
  return `${option.airline}\n${priceLine}\n${origin} → ${destination}, ${date}`;
}

// Uses only genuinely bookable fares (same availability rule as
// cabinBucketsForFlight), not FlightOption.fare — a search module's
// top-level "cheapest overall" figure can still reflect a sold-out class,
// which must not win an airline-vs-airline sort or a "cheapest" display.
export function cheapestOf(options: FlightOption[]): number {
  const fares = options.flatMap((o) => cabinBucketsForFlight(o).map(({ fareClass }) => fareClass.fare as number));
  return fares.length > 0 ? Math.min(...fares) : Infinity;
}

export function cheapestFareClassName(option: FlightOption): string | null {
  const available = option.fareClasses.filter((c: FareClassOption) => !c.soldOut && c.fare != null);
  if (available.length === 0) return null;
  const cheapest = available.reduce((min, c) => ((c.fare as number) < (min.fare as number) ? c : min));
  return cheapest.name;
}

// Same selection as cheapestFareClassName, but returns the full fare-class
// record — baggage/refund policy live there, not on FlightOption itself.
export function cheapestFareClass(option: FlightOption): FareClassOption | null {
  const available = option.fareClasses.filter((c) => !c.soldOut && c.fare != null);
  if (available.length === 0) return null;
  return available.reduce((min, c) => ((c.fare as number) < (min.fare as number) ? c : min));
}

// One row per airline — its cheapest available flight on the leg. Shared by
// the in-chat comparison card and the shareable quote image so both show
// the same set of flights.
export function cheapestPerAirline(options: FlightOption[]): FlightOption[] {
  const byAirline = new Map<string, FlightOption[]>();
  for (const o of options) {
    if (!byAirline.has(o.airline)) byAirline.set(o.airline, []);
    byAirline.get(o.airline)!.push(o);
  }
  return Array.from(byAirline.values())
    .map((opts) => [...opts].sort((a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity))[0])
    .sort((a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity));
}

// Fare class names vary a lot in the raw data ("Economy Promo", "Economy
// Saver", "Premium Economy Flex", "Business Flex", "FIRST CLASS",
// "ValuePlus", "ValueBusiness", ...) — collapse to the three short labels
// the default view shows. Live-verified bug this fixes (2026-08-08,
// XeJet ABV-LOS): a genuine "FIRST CLASS" fare (₦260,501) silently fell
// through to "Economy" because the old check only looked for the literal
// substrings "business"/"premium".
// ValueJet's "ValuePlus" is economy: its classes are B and S, the dearest
// economy ones (premium is "ValuePremium", D and W). It was counted as
// premium until 2026-12-19, so a flight with only S left was said to have
// no economy seats.
export function shortCabinClass(rawName: string | null): string {
  if (!rawName) return "Economy";
  const n = rawName.toLowerCase().replace(/\s+/g, "");
  // First class has no dedicated bucket in this 3-tier view — folding it
  // into "Business" is still far more honest than "Economy" and needs no
  // new UI category to support it.
  if (n.includes("business") || n.includes("first") || n.includes("executive")) return "Business";
  if (n.includes("premium")) return "Premium Eco";
  return "Economy";
}

// Groups a flight's available fare classes by cabin bucket (Economy /
// Premium Eco / Business) and returns the cheapest fare within EACH
// present bucket — not just the single overall-cheapest fare. Fixes the
// reported bug where a flight offering both Economy and Business showed
// only the Economy line, silently hiding the Business option from the
// comparison. Bucket order in the output always leads with the cheapest
// bucket first (almost always Economy, but not assumed).
// Exported so the public flight search (/flight) prices flights with this
// exact rule instead of a copy.
export function cabinBucketsForFlight(option: FlightOption): { bucket: string; fareClass: FareClassOption }[] {
  const available = option.fareClasses.filter((c) => !c.soldOut && c.fare != null);
  const cheapestPerBucket = new Map<string, FareClassOption>();
  for (const fc of available) {
    const bucket = shortCabinClass(fc.name);
    const existing = cheapestPerBucket.get(bucket);
    if (!existing || (fc.fare as number) < (existing.fare as number)) {
      cheapestPerBucket.set(bucket, fc);
    }
  }
  return Array.from(cheapestPerBucket.entries())
    .map(([bucket, fareClass]) => ({ bucket, fareClass }))
    .sort((a, b) => (a.fareClass.fare as number) - (b.fareClass.fare as number));
}

// One line per distinct cabin bucket available on this flight departure —
// e.g. a flight with both Economy and Premium availability produces two
// lines at the same departure time, so neither gets hidden behind the
// other. Appends the exact remaining-seat count only when it's below 5
// AND the source actually reported a number (never invented/estimated).
// Two flights of one airline leaving at the same time (ValueJet VK217 4:00-5:15
// and VK241 4:00-6:15): the one that arrives later, likely with a stop, is
// marked "+1" after its time.
function isLongerSameTime(option: FlightOption, all: FlightOption[]): boolean {
  const length = (o: FlightOption) => o.durationMinutes ?? arrivalMinutes(o);
  const mine = length(option);
  if (mine == null) return false;
  return all.some((o) => o !== option && o.departureTime === option.departureTime && (length(o) ?? Infinity) < mine);
}

function arrivalMinutes(o: FlightOption): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(o.arrivalTime ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Seats left on the cheapest fare, always when the airline shows it: Air Peace,
// Aero, Ibom, Arik (2026-12-22), then United, Enugu, XeJet, ValueJet and Rano.
const ALWAYS_SEATS = /air\s*peace|aero|ibom|arik|united|enugu|xejet|valuejet|rano/i;

function formatCabinLines(option: FlightOption, longer = false, stopCity?: (code: string) => string, nameEconomy = false): string[] {
  const stops = stopCity ? stopsLabel(option.seatStatus, stopCity) : null;
  const time = formatTime12h(option.departureTime);
  const buckets = cabinBucketsForFlight(option);
  if (buckets.length === 0) {
    // Silent per spec — a departure with every fare class sold out just
    // doesn't appear, rather than showing an "unavailable" line.
    return [];
  }
  // "01:05 PM @146,000" (departure time only, no ₦ sign), plus "| 3 seats left" only
  // when the airline reports fewer than 5 (never guessed). Another cabin
  // leads the line ("Business | ..."), and economy too when the quote has several.
  return buckets.map(({ bucket, fareClass }) => {
    let line = `${padHour(time)}${longer && !stops ? " +1" : ""} @${Math.round(fareClass.fare as number).toLocaleString("en-US")}`;
    if (bucket !== "Economy" || nameEconomy) line = `${cabinLabel(bucket)} | ${line}`;
    if (stops) line += ` | ${stops}`;
    // The airlines above: the seats left always, when known (TDIS, 2026-12-22).
    const always = ALWAYS_SEATS.test(option.airline ?? "");
    if (fareClass.seatsLeft != null && fareClass.seatsLeft > 0 && (always || fareClass.seatsLeft < 5)) {
      line += ` | ${fareClass.seatsLeft} seat${fareClass.seatsLeft === 1 ? "" : "s"} left`;
    }
    return line;
  });
}

// "8:30 AM" -> "08:30 AM", so quote lines line up.
function padHour(time12: string): string {
  return /^\d:/.test(time12) ? `0${time12}` : time12;
}

// The next available fare above `fare` in the same cabin bucket, or null.
// Shown when only 1–2 seats are left at the cheaper price.
export function nextFareInCabin(option: FlightOption, bucket: string, fare: number): number | null {
  const next = option.fareClasses
    .filter((c) => !c.soldOut && c.fare != null && c.fare > fare && shortCabinClass(c.name) === bucket)
    .sort((a, b) => (a.fare as number) - (b.fare as number))[0];
  return next ? (next.fare as number) : null;
}

export function formatTime12h(time24: string): string {
  const match = time24.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return time24;
  let hours = parseInt(match[1], 10);
  const minutes = match[2];
  const period = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${minutes} ${period}`;
}

export function formatNaira(amount: number): string {
  return `${NAIRA}${amount.toLocaleString()}`;
}

// ─── Cabin choice ───────────────────────────────────────────────────────
// Quotes show Economy only unless the message asks for another cabin:
//   "biz" / "business" / "business class" / "first class"  -> Business
//   "premium" / "premium economy"                           -> Premium Eco
//   "eco" / "economy" / "economy class"                     -> Economy
// Several can be combined ("biz and eco", "business class and economy").
export type CabinBucket = "Economy" | "Premium Eco" | "Business";

export function requestedCabins(text: string): CabinBucket[] {
  const t = text.toLowerCase();
  // "Q all" / "Q ABV LOS all ValueJet": every cabin (TDIS, 2026-12-17).
  // Not "all airlines" / "all of" / "all the".
  if (/\ball\b(?!\s+(?:airlines?|of|the|flights?)\b)/.test(t)) return ["Economy", "Premium Eco", "Business"];
  const premium = /\bpremium\b/.test(t);
  // "premium economy" asks for premium, not plain economy.
  const withoutPremiumEco = t.replace(/\bpremium\s+eco(?:nomy)?\b/g, " ");
  const economy = /\b(?:eco|economy|econ)\b/.test(withoutPremiumEco);
  const business = /\b(?:biz|business|bizclass|first\s+class)\b/.test(t);
  const cabins: CabinBucket[] = [];
  if (economy) cabins.push("Economy");
  if (premium) cabins.push("Premium Eco");
  if (business) cabins.push("Business");
  return cabins.length > 0 ? cabins : ["Economy"];
}

// Keeps only the fare classes in the requested cabins; a flight left with
// no bookable fare in those cabins is dropped.
export function filterResultByCabins<T extends FlightSearchResult>(result: T, cabins: CabinBucket[]): T {
  const wanted = new Set<string>(cabins);
  const options = result.options
    .map((o) => {
      const fareClasses = o.fareClasses.filter((c) => wanted.has(shortCabinClass(c.name)));
      const fares = fareClasses.filter((c) => !c.soldOut && c.fare != null).map((c) => c.fare as number);
      return { ...o, fareClasses, fare: fares.length > 0 ? Math.min(...fares) : null };
    })
    .filter((o) => o.fare != null);
  return { ...result, options };
}

/**
 * Like filterResultByCabins, but an airline with no seats in any asked cabin
 * keeps its other cabins, marked with cabinFallback, so the quote can say
 * "No economy" and list what is available (TDIS, 2026-12-15).
 */
export function filterResultByCabinsWithFallback<T extends FlightSearchResult>(result: T, cabins: CabinBucket[]): T {
  const filtered = filterResultByCabins(result, cabins);
  const kept = new Set(filtered.options.map((o) => o.airline));
  const label = describeCabins(cabins);
  const fallback = result.options
    .filter((o) => !kept.has(o.airline) && cabinBucketsForFlight(o).length > 0)
    .map((o) => ({ ...o, cabinFallback: label }));
  return { ...filtered, options: [...filtered.options, ...fallback] };
}

export function describeCabins(cabins: CabinBucket[]): string {
  return cabins.map((c) => (c === "Premium Eco" ? "Premium Economy" : c)).join(" / ");
}
