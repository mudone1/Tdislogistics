// International fares from Google Flights (google.com/travel/flights).
//
// The results page for a plain-text query, e.g.
//   /travel/flights?q=Flights to LGW from LOS on 2026-12-20 oneway business class&curr=NGN
// carries the flight list in its page data (AF_initDataCallback 'ds:1'),
// so no browser is needed. Checked 2026-12-09. Per flight item:
//   item[0][1]  airline names     item[0][2]  legs
//   item[0][4]  [y, m, d]         item[1][0][1]  price (NGN)
//   leg[3] / leg[6]  from / to    leg[8] / leg[10]  [hour, minute]
//   leg[22]  [airline code, flight number]
//
// Quote price = Google's fare + 3% (GOOGLE_FLIGHTS_MARKUP_PERCENT to
// change). Air Peace fares then get Air Peace's ₦100 rounding.

import type { FlightOption, FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";
import { roundAirPeaceFare } from "../flybro/FlyBroSearch";

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 20_000;
const MAX_PER_AIRLINE = 3;
const MAX_AIRLINES = 8;

export function markupPercent(): number {
  const raw = process.env.GOOGLE_FLIGHTS_MARKUP_PERCENT;
  const n = raw != null && raw.trim() !== "" ? Number(raw) : 3;
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

// Quote cabin -> words added to the Google query, and the fare-class name
// the quote's cabin filter reads.
const CABINS: Record<string, { words: string; name: string }> = {
  Economy: { words: "", name: "Economy" },
  "Premium Eco": { words: " premium economy", name: "Premium Economy" },
  Business: { words: " business class", name: "Business" },
};

type Json = unknown;
const arr = (v: Json): Json[] | null => (Array.isArray(v) ? v : null);

function hhmm(t: Json): string | null {
  const a = arr(t);
  if (!a || typeof a[0] !== "number") return null;
  const m = typeof a[1] === "number" ? a[1] : 0;
  return `${String(a[0]).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function pageData(html: string): Json[] {
  const m = html.match(/AF_initDataCallback\(\{key: 'ds:1', hash: '[^']*', data:([\s\S]*?), sideChannel: \{\}\}\);/);
  if (!m) throw new Error("Google Flights returned no flight data (page blocked or changed)");
  const data = arr(JSON.parse(m[1]));
  if (!data) throw new Error("Google Flights flight data had an unexpected shape");
  return data;
}

function toOption(item: Json, query: FlightSearchQuery, fareName: string, pct: number): FlightOption | null {
  const it = arr(item);
  const f = arr(it?.[0]);
  const legs = arr(f?.[2]);
  if (!f || !legs || legs.length === 0) return null;
  const price = arr(arr(arr(it?.[1])?.[0]))?.[1];
  if (typeof price !== "number" || price <= 0) return null;

  const date = arr(f[4]);
  if (date && date.length === 3) {
    const iso = `${date[0]}-${String(date[1]).padStart(2, "0")}-${String(date[2]).padStart(2, "0")}`;
    if (iso !== query.date) return null;
  }

  const first = arr(legs[0])!;
  const last = arr(legs[legs.length - 1])!;
  const departure = hhmm(first[8]);
  if (!departure) return null;
  const names = (arr(f[1]) ?? []).filter((n): n is string => typeof n === "string");
  const airline = names.join("/") || "International";
  const flightNumbers = legs
    .map((l) => arr(arr(l)?.[22]))
    .map((n) => (n && typeof n[0] === "string" ? `${n[0]}${n[1] ?? ""}` : null))
    .filter((n): n is string => !!n);
  const stops = legs.slice(0, -1).map((l) => arr(l)?.[6]).filter((c): c is string => typeof c === "string");

  let fare = Math.round(price * (1 + pct / 100));
  if (/air peace/i.test(airline)) fare = roundAirPeaceFare(fare);

  return {
    airline,
    flightNumber: flightNumbers.join(" / ") || null,
    departureTime: departure,
    arrivalTime: hhmm(last[10]),
    date: query.date,
    durationMinutes: typeof f[9] === "number" ? f[9] : null,
    fare,
    currency: "NGN",
    seatStatus: stops.length === 0 ? null : `${stops.length} stop${stops.length > 1 ? "s" : ""} via ${stops.join(", ")}`,
    fareClasses: [
      { name: fareName, fare, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null },
    ],
    raw: `Google Flights ${flightNumbers.join("/")} ${departure}`,
  };
}

// Does the customer's message name this airline? Compares the airline's
// distinctive words ("Kenya Airways" -> kenya, "EgyptAir" -> egyptair,
// "Air Peace" -> peace) with the message, so "Emirates", "egypt air" or
// "virgin" all count.
const GENERIC_WORDS = new Set(["air", "airline", "airlines", "airways", "international", "the", "and"]);
const WEAK_WORDS = new Set(["south", "north", "east", "west", "united", "royal", "middle", "express", "african"]);

function namedInMessage(airline: string, hint: string | undefined): boolean {
  if (!hint) return false;
  const msgWords = new Set(hint.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const msgCompact = hint.toLowerCase().replace(/[^a-z]/g, "");
  return airline.split("/").some((part) => {
    const words = part.toLowerCase().split(/[^a-z]+/).filter((w) => w && !GENERIC_WORDS.has(w));
    if (words.some((w) => w.length >= 3 && !WEAK_WORDS.has(w) && msgWords.has(w))) return true;
    const compact = words.join("");
    return compact.length >= 5 && msgCompact.includes(compact);
  });
}

// Cheapest few per airline, cheapest airlines first. Air Peace, and any
// airline the customer named, are always kept when they're in the results.
export function shortlist(options: FlightOption[], hint?: string): FlightOption[] {
  const byKey = new Map<string, FlightOption>();
  for (const o of options) {
    const key = `${o.airline}|${o.departureTime}`;
    const existing = byKey.get(key);
    if (!existing || (o.fare ?? Infinity) < (existing.fare ?? Infinity)) byKey.set(key, o);
  }
  const byAirline = new Map<string, FlightOption[]>();
  for (const o of byKey.values()) {
    if (!byAirline.has(o.airline)) byAirline.set(o.airline, []);
    byAirline.get(o.airline)!.push(o);
  }
  const groups = Array.from(byAirline.values())
    .map((opts) => opts.sort((a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity)).slice(0, MAX_PER_AIRLINE))
    .sort((a, b) => (a[0].fare ?? Infinity) - (b[0].fare ?? Infinity));
  const kept = groups.slice(0, MAX_AIRLINES);
  for (const g of groups) {
    if (kept.includes(g)) continue;
    if (/air peace/i.test(g[0].airline) || namedInMessage(g[0].airline, hint)) kept.push(g);
  }
  return kept.flat();
}

async function searchCabin(query: FlightSearchQuery, cabin: string, pct: number): Promise<FlightOption[]> {
  const cfg = CABINS[cabin] ?? CABINS.Economy;
  const params = new URLSearchParams({
    q: `Flights to ${query.destination} from ${query.origin} on ${query.date} oneway${cfg.words}`,
    curr: "NGN",
    hl: "en",
    ucbcb: "1", // Google's own no-cookie-banner flag (what its consent redirect adds)
  });
  const res = await fetch(`https://www.google.com/travel/flights?${params}`, {
    headers: { "user-agent": USER_AGENT, "accept-language": "en-US,en;q=0.9", accept: "text/html" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google Flights HTTP ${res.status}`);
  const data = pageData(await res.text());
  const items = [...(arr(arr(data[2])?.[0]) ?? []), ...(arr(arr(data[3])?.[0]) ?? [])];
  const options = items
    .map((it) => toOption(it, query, cfg.name, pct))
    .filter((o): o is FlightOption => o !== null);
  console.log(`[google-flights ${cfg.name}] ${query.origin}->${query.destination} ${query.date}: ${items.length} found, ${options.length} priced`);
  return shortlist(options, query.airlineHint);
}

export async function searchGoogleFlights(query: FlightSearchQuery): Promise<FlightSearchResult> {
  const pct = markupPercent();
  const cabins = query.cabins && query.cabins.length > 0 ? query.cabins : ["Economy"];
  const settled = await Promise.allSettled(cabins.map((c) => searchCabin(query, c, pct)));
  const options = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  const errors = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected").map((s) => String(s.reason?.message ?? s.reason));
  if (options.length === 0 && errors.length > 0) throw new Error(errors[0]);
  return { query, options, searchedAt: new Date().toISOString() };
}
