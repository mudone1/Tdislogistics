import { AIRPORT_ALIASES } from "@/modules/travel-assistant/parser/aliases";
import { AIRPORTS, isKnownAirport } from "@/flights/lib/airports";
import { addDays, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import type { Passengers, RequiredField, SearchRequest, TripType } from "../model";

// Natural-language search. Deterministic: free, instant and unit-tested.
// Its ONLY output is a partial SearchRequest; it has no search path of its
// own, so typed and form searches behave identically.

export interface ParsedTrip {
  tripType?: TripType;
  origin?: string;
  destination?: string;
  departDate?: string;
  returnDate?: string;
  passengers?: Passengers;
  /** A place the customer named that we don't serve (e.g. "Minna"). */
  unknownPlace?: string;
}

// The bot's alias table, limited to airports the flight search offers, plus a few
// extra spellings and every IATA code we list.
const ALIASES: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(AIRPORT_ALIASES)) if (isKnownAirport(v)) out[k] = v;
  for (const a of AIRPORTS) {
    out[a.code.toLowerCase()] = a.code;
    out[a.city.toLowerCase()] = a.code;
  }
  Object.assign(out, { lasgidi: "LOS", "akwa ibom": "QUO", ibadan: "IBA", "port harcourt": "PHC" });
  return out;
})();
const ALIAS_KEYS = Object.keys(ALIASES).sort((a, b) => b.length - a.length);
const SERVED_ELSEWHERE = Object.entries(AIRPORT_ALIASES).filter(([, v]) => !isKnownAirport(v)).map(([k]) => k);

const NUMW: Record<string, number> = { one: 1, a: 1, an: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const NUM = "(\\d+|one|a|an|two|three|four|five|six|seven|eight|nine)";
const ROUND_TRIP = /\b(return(?:ing)?|round[\s-]?trip|coming back|back on|and back)\b/;
// Words that introduce the RETURN date. "Round trip" only sets the trip
// type: "round trip Lagos to Abuja tomorrow" departs tomorrow.
const RETURN_SPLIT = /\b(return(?:ing)?|coming back|back on|and back)\b/;

const escapeRe = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMW[w] ?? NaN);

export function parseNaturalLanguage(raw: string, today: Date = startOfToday()): ParsedTrip {
  const t = " " + raw.toLowerCase().replace(/[,.!?;]/g, " ").replace(/\s+/g, " ").trim() + " ";
  const out: ParsedTrip = {};

  const rt = t.match(ROUND_TRIP);
  if (/\bone[\s-]?way\b/.test(t)) out.tripType = "ONE_WAY";
  else if (rt) out.tripType = "ROUND_TRIP";

  const route = extractRoute(t);
  if (route.origin) out.origin = route.origin;
  if (route.destination) out.destination = route.destination;
  if (!route.origin || !route.destination) {
    const unknown = SERVED_ELSEWHERE.find((k) => new RegExp(`\\b${escapeRe(k)}\\b`).test(t));
    if (unknown) out.unknownPlace = unknown;
  }

  const split = out.tripType === "ROUND_TRIP" ? t.match(RETURN_SPLIT) : null;
  if (split) {
    const outbound = extractDate(t.slice(0, split.index), today, null);
    if (outbound) out.departDate = outbound;
    const back = extractDate(t.slice(split.index), today, outbound ? fromISODate(outbound) : null);
    if (back) out.returnDate = back;
  } else {
    const d = extractDate(t, today, null);
    if (d) out.departDate = d;
  }

  const pax = extractPassengers(t);
  if (pax) out.passengers = pax;
  return out;
}

function airportIn(fragment: string): string | null {
  const f = " " + fragment.trim() + " ";
  let best: { i: number; code: string } | null = null;
  for (const k of ALIAS_KEYS) {
    const i = f.lastIndexOf(" " + k + " ");
    if (i >= 0 && (!best || i > best.i)) best = { i, code: ALIASES[k]! };
  }
  return best?.code ?? null;
}

function extractRoute(t: string): { origin?: string; destination?: string } {
  let m = t.match(/from ([a-z\s-]+?) to ([a-z\s-]+?)(?= on | for | next | this | tomorrow| today| in | with | and | return| round| back| \d| one|$)/);
  if (!m) m = t.match(/(?:^| )([a-z-]+(?: [a-z-]+)?) to ([a-z-]+(?: [a-z-]+)?)(?= |$)/);
  if (m) {
    const o = airportIn(m[1]!), d = airportIn(m[2]!);
    if (o || d) return { origin: o ?? undefined, destination: d ?? undefined };
  }
  m = t.match(/\b([a-z]{2,})\s*[-/]\s*([a-z]{2,})\b/);
  if (m) {
    const o = airportIn(m[1]!), d = airportIn(m[2]!);
    if (o && d) return { origin: o, destination: d };
  }
  // Fallback: the places mentioned, in the order mentioned.
  const hits: { i: number; code: string }[] = [];
  for (const k of ALIAS_KEYS) {
    const re = new RegExp(`(?<![a-z])${escapeRe(k)}(?![a-z])`, "g");
    let x: RegExpExecArray | null;
    while ((x = re.exec(t))) hits.push({ i: x.index, code: ALIASES[k]! });
  }
  hits.sort((a, b) => a.i - b.i);
  const uniq: { i: number; code: string }[] = [];
  for (const h of hits) if (!uniq.some((u) => Math.abs(u.i - h.i) < 3)) uniq.push(h);
  if (uniq.length >= 2) return { origin: uniq[0]!.code, destination: uniq[1]!.code };
  if (uniq.length === 1) {
    const lone = uniq[0]!;
    return /\bto $/.test(t.slice(Math.max(0, lone.i - 4), lone.i)) ? { destination: lone.code } : { origin: lone.code };
  }
  return {};
}

function resolveDayMonth(day: number, month: number, today: Date): string | null {
  let c = new Date(today.getFullYear(), month, day);
  if (c.getMonth() !== month) return null; // e.g. 31 Feb
  if (c < today) c = new Date(today.getFullYear() + 1, month, day);
  return toISODate(c);
}

function extractDate(t: string, today: Date, ref: Date | null): string | null {
  if (/\b(today|tonight)\b/.test(t)) return toISODate(today);
  if (/\bday after tomorrow\b/.test(t)) return toISODate(addDays(today, 2));
  if (/\btomorrow\b/.test(t)) return toISODate(addDays(today, 1));

  let m = t.match(/\bin (\d+|a|one|two|three|four|five|six|seven) (days?|weeks?)\b/);
  if (m) {
    const n = toNum(m[1]!);
    return toISODate(addDays(ref ?? today, m[2]!.startsWith("week") ? n * 7 : n));
  }
  m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?(?: of)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (m) return resolveDayMonth(Number(m[1]), MONTHS[m[2]!]!, today);
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?\b/);
  if (m) return resolveDayMonth(Number(m[2]), MONTHS[m[1]!]!, today);

  m = t.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (m) {
    // "Friday" / "next Friday" / "this Friday" = the coming Friday (never
    // today). Open decision §8.10; the form always shows the date chosen.
    const base = ref ?? today;
    let diff = (WEEKDAYS.indexOf(m[1]!) - base.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    return toISODate(addDays(base, diff));
  }

  m = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (m) {
    const day = Number(m[1]), month = Number(m[2]) - 1;
    if (month >= 0 && month < 12 && day >= 1 && day <= 31) return resolveDayMonth(day, month, today);
  }

  m = t.match(/\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)\b/) ?? t.match(/\bon (\d{1,2})\b/);
  if (m) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) {
      const base = ref ?? today;
      let c = new Date(base.getFullYear(), base.getMonth(), day);
      if (c < base) c = new Date(base.getFullYear(), base.getMonth() + 1, day);
      return toISODate(c);
    }
  }
  return null;
}

function extractPassengers(t: string): Passengers | null {
  let adults: number | null = null, children = 0, infants = 0, found = false;
  let m = t.match(new RegExp(`\\b${NUM} (adults?|grown[\\s-]?ups?)\\b`));
  if (m) { adults = toNum(m[1]!); found = true; }
  m = t.match(new RegExp(`\\b${NUM} (child|children|kids?)\\b`));
  if (m) { children = toNum(m[1]!); found = true; }
  m = t.match(new RegExp(`\\b${NUM} (infants?|babies|baby)\\b`));
  if (m) { infants = toNum(m[1]!); found = true; }
  else if (/\b(my|a|with) baby\b|\binfant\b/.test(t)) { infants = 1; found = true; }
  m = t.match(new RegExp(`\\b${NUM} (people|persons|passengers|pax|of us|travell?ers)\\b`));
  if (m && adults == null) { adults = toNum(m[1]!); found = true; }
  if (adults == null && /\b(me and my (wife|husband|partner|friend)|two of us|a couple)\b/.test(t)) { adults = 2; found = true; }
  if (!found) return null;
  const p = { adults: adults ?? 1, children, infants };
  return [p.adults, p.children, p.infants].every((n) => Number.isInteger(n) && n >= 0) ? p : null;
}

// ---------------------------------------------------------------------------
// Applying a sentence to the current form, and deciding what to ask next.
// ---------------------------------------------------------------------------

export interface Interpretation {
  request: SearchRequest;
  parsed: ParsedTrip;
  changed: (keyof SearchRequest)[];
  /** Fields to ask about, in order. Empty = ready to search. */
  ask: RequiredField[];
}

export function interpret(text: string, current: SearchRequest, today: Date = startOfToday()): Interpretation {
  const parsed = parseNaturalLanguage(text, today);
  const next: SearchRequest = { ...current, passengers: { ...current.passengers } };
  const changed: (keyof SearchRequest)[] = [];

  if (parsed.tripType) { next.tripType = parsed.tripType; changed.push("tripType"); }
  else if (parsed.returnDate) { next.tripType = "ROUND_TRIP"; changed.push("tripType"); }
  for (const k of ["origin", "destination", "departDate", "returnDate"] as const) {
    if (parsed[k]) { next[k] = parsed[k]!; changed.push(k); }
  }
  if (parsed.passengers) { next.passengers = parsed.passengers; changed.push("passengers"); }
  if (next.tripType === "ONE_WAY") next.returnDate = null;
  if (next.returnDate && next.departDate && next.returnDate < next.departDate) next.returnDate = null;

  const ask: RequiredField[] = [];
  if (!next.origin) ask.push("origin");
  if (!next.destination || next.destination === next.origin) ask.push("destination");
  // The date is essential: if the sentence didn't say one, ask rather than
  // silently searching whatever date was already in the form.
  if (!parsed.departDate) ask.push("departDate");
  if (next.tripType === "ROUND_TRIP" && !next.returnDate) ask.push("returnDate");
  return { request: next, parsed, changed, ask };
}
