import { AIRPORT_ALIASES } from "@/modules/travel-assistant/parser/aliases";
import { AIRPORTS, isKnownAirport } from "@/flights/lib/airports";
import { AIRLINE_CHOICES } from "@/flights/lib/airlines";
import { addDays, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import { MAX_LEGS, type Passengers, type RequiredField, type SearchRequest, type TripType } from "../model";

// Natural-language search. Deterministic: free, instant and unit-tested.
// Its ONLY output is a partial SearchRequest; it has no search path of its
// own, so typed and form searches behave identically.

export interface ParsedTrip {
  tripType?: TripType;
  origin?: string;
  destination?: string;
  departDate?: string;
  returnDate?: string;
  /** Multi-city: the flights after the first, each from the previous place. */
  nextLegs?: { destination: string; date?: string }[];
  passengers?: Passengers;
  /** Airlines the customer named (AIRLINE_CHOICES ids). */
  airlines?: string[];
  /** A place the customer named that we don't serve (e.g. "Minna"). */
  unknownPlace?: string;
}

// IATA codes that are also everyday English words: recognised only by the
// city name ("Manchester", not "man").
const WORD_CODES = new Set(["ADD", "CAN", "MAN", "ROB", "MED", "DEL", "BOM", "COO", "ANA"]);

// The bot's alias table, limited to airports the flight search offers, plus a few
// extra spellings and every IATA code we list.
const ALIASES: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(AIRPORT_ALIASES)) if (isKnownAirport(v) && !(WORD_CODES.has(v) && k === v.toLowerCase())) out[k] = v;
  for (const a of AIRPORTS) {
    if (!WORD_CODES.has(a.code)) out[a.code.toLowerCase()] = a.code;
    out[plain(a.city)] = a.code;
  }
  Object.assign(out, { lasgidi: "LOS", "akwa ibom": "QUO", ibadan: "IBA", "port harcourt": "PHC" });
  return out;
})();
const ALIAS_KEYS = Object.keys(ALIASES).sort((a, b) => b.length - a.length);
const SERVED_ELSEWHERE = Object.entries(AIRPORT_ALIASES).filter(([, v]) => !isKnownAirport(v)).map(([k]) => k);

// Airline names to look for, longest first ("air peace" before "peace").
const AIRLINE_TERMS: { term: string; id: string }[] = AIRLINE_CHOICES
  .flatMap((c) => [...new Set([c.name, ...c.match].map(plain))].map((term) => ({ term, id: c.id })))
  .sort((a, b) => b.term.length - a.term.length);

const NUMW: Record<string, number> = { one: 1, a: 1, an: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const NUM = "(\\d+|one|a|an|two|three|four|five|six|seven|eight|nine)";
const ROUND_TRIP = /\b(return(?:ing)?|round[\s-]?trip|coming back|back on|and back)\b/;
// Words that introduce the RETURN date. "Round trip" only sets the trip
// type: "round trip Lagos to Abuja tomorrow" departs tomorrow.
const RETURN_SPLIT = /\b(return(?:ing)?|coming back|back on|and back)\b/;
const MULTI_CITY = /\bmulti[\s-]?(city|destination|stop)\b/;

const escapeRe = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMW[w] ?? NaN);
/** Lower case, accents dropped ("Lomé" → "lome"). */
function plain(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function parseNaturalLanguage(raw: string, today: Date = startOfToday()): ParsedTrip {
  let t = " " + plain(raw).replace(/[–—→>]+/g, " - ").replace(/[,.!?;]/g, " ").replace(/\s+/g, " ").trim() + " ";
  const out: ParsedTrip = {};

  // Airline names first, then blanked out so "Ibom Air" isn't read as Uyo.
  const named = extractAirlines(t);
  if (named.ids.length) out.airlines = named.ids;
  t = named.rest;

  const rt = t.match(ROUND_TRIP);
  if (/\bone[\s-]?way\b/.test(t)) out.tripType = "ONE_WAY";
  else if (rt) out.tripType = "ROUND_TRIP";

  const places = placesInOrder(t);
  const dates = datesInOrder(t, today);

  // Three or more places: "Abuja Lagos Abuja" is a round trip; "Abuja to
  // Lagos, then on to Jos" is multi-city. Dates go to the flights in order.
  if (places.length >= 3) {
    out.origin = places[0];
    out.destination = places[1];
    if (dates[0]) out.departDate = dates[0];
    if (places.length === 3 && places[2] === places[0] && !MULTI_CITY.test(t)) {
      out.tripType = "ROUND_TRIP";
      if (dates[1]) out.returnDate = dates[1];
    } else {
      out.tripType = "MULTI_CITY";
      out.nextLegs = places.slice(2, MAX_LEGS + 1).map((destination, i) => (dates[i + 1] ? { destination, date: dates[i + 1] } : { destination }));
    }
  } else {
    const route = extractRoute(t);
    if (route.origin) out.origin = route.origin;
    if (route.destination) out.destination = route.destination;
    if (!route.origin || !route.destination) {
      const unknown = SERVED_ELSEWHERE.find((k) => new RegExp(`\\b${escapeRe(k)}\\b`).test(t));
      if (unknown) out.unknownPlace = unknown;
    }

    if (out.tripType === "ROUND_TRIP" && dates.length >= 2) {
      out.departDate = dates[0];
      out.returnDate = dates[1];
    } else {
      const split = out.tripType === "ROUND_TRIP" ? t.match(RETURN_SPLIT) : null;
      if (split) {
        const outbound = extractDate(t.slice(0, split.index), today, null);
        if (outbound) out.departDate = outbound;
        const back = extractDate(t.slice(split.index), today, outbound ? fromISODate(outbound) : null);
        if (back) out.returnDate = back;
      } else if (dates[0]) {
        out.departDate = dates[0];
      }
    }
  }

  const pax = extractPassengers(t);
  if (pax) out.passengers = pax;
  return out;
}

function extractAirlines(t: string): { ids: string[]; rest: string } {
  const ids: string[] = [];
  let rest = t;
  for (const { term, id } of AIRLINE_TERMS) {
    const re = new RegExp(`(?<![a-z])${escapeRe(term)}(?![a-z])`, "g");
    if (!re.test(rest)) continue;
    if (!ids.includes(id)) ids.push(id);
    rest = rest.replace(re, (m) => " ".repeat(m.length));
  }
  // In the order the customer said them.
  ids.sort((a, b) => t.indexOf(firstTerm(t, a)) - t.indexOf(firstTerm(t, b)));
  return { ids, rest };
}
function firstTerm(t: string, id: string): string {
  return AIRLINE_TERMS.filter((x) => x.id === id).map((x) => x.term).find((term) => t.includes(term)) ?? "";
}

/** Every place named, in order; overlapping names count once ("akwa ibom", not also "ibom"). */
function placesInOrder(t: string): string[] {
  const taken: boolean[] = [];
  const hits: { i: number; code: string }[] = [];
  for (const k of ALIAS_KEYS) {
    const re = new RegExp(`(?<![a-z])${escapeRe(k)}(?![a-z])`, "g");
    let x: RegExpExecArray | null;
    while ((x = re.exec(t))) {
      const end = x.index + k.length;
      let free = true;
      for (let j = x.index; j < end; j++) if (taken[j]) { free = false; break; }
      if (!free) continue;
      for (let j = x.index; j < end; j++) taken[j] = true;
      hits.push({ i: x.index, code: ALIASES[k]! });
    }
  }
  hits.sort((a, b) => a.i - b.i);
  // "Lagos (LOS)" names one place, not two.
  return hits.map((h) => h.code).filter((c, i, a) => i === 0 || c !== a[i - 1]);
}

const DATE_PATTERNS: RegExp[] = [
  /\bday after tomorrow\b/g,
  /\b(today|tonight|tomorrow)\b/g,
  /\bin (\d+|a|one|two|three|four|five|six|seven) (days?|weeks?)\b/g,
  /\b(\d{1,2})(?:st|nd|rd|th)?(?: of)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g,
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?\b/g,
  /\b(?:next |this )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g,
  /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/g,
  /\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)\b/g,
];

/** Every date in the sentence, in order; each later one counts on from the one before. */
function datesInOrder(t: string, today: Date): string[] {
  // Most specific pattern first ("5th of December" beats "the 5th"), then in sentence order.
  const found: { i: number; end: number; text: string }[] = [];
  for (const re of DATE_PATTERNS) {
    for (const m of t.matchAll(re)) {
      const i = m.index!, end = i + m[0].length;
      if (!found.some((f) => i < f.end && end > f.i)) found.push({ i, end, text: m[0] });
    }
  }
  found.sort((a, b) => a.i - b.i);
  const out: string[] = [];
  let ref: Date | null = null;
  for (const f of found) {
    let iso = extractDate(` ${f.text} `, today, ref);
    if (!iso) continue;
    // "15 December ... 2 January": the later date is in the next year.
    while (ref && fromISODate(iso) < ref && /[a-z]{3}/.test(f.text) && !/\b(today|tonight|tomorrow)\b/.test(f.text)) {
      const d = fromISODate(iso);
      iso = toISODate(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()));
    }
    out.push(iso);
    ref = fromISODate(iso);
  }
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
  const next: SearchRequest = { ...current, passengers: { ...current.passengers }, nextLegs: [...current.nextLegs], airlines: [...current.airlines] };
  const changed: (keyof SearchRequest)[] = [];

  if (parsed.tripType) { next.tripType = parsed.tripType; changed.push("tripType"); }
  else if (parsed.returnDate) { next.tripType = "ROUND_TRIP"; changed.push("tripType"); }
  else if (current.tripType === "MULTI_CITY" && parsed.destination) { next.tripType = "ONE_WAY"; changed.push("tripType"); }
  for (const k of ["origin", "destination", "departDate", "returnDate"] as const) {
    if (parsed[k]) { next[k] = parsed[k]!; changed.push(k); }
  }
  if (next.tripType === "MULTI_CITY") {
    if (parsed.nextLegs) {
      next.nextLegs = parsed.nextLegs.map((l) => ({ destination: l.destination, date: l.date ?? null }));
      changed.push("nextLegs");
    }
  } else {
    next.nextLegs = [];
  }
  if (parsed.passengers) { next.passengers = parsed.passengers; changed.push("passengers"); }
  if (parsed.airlines) { next.airlines = parsed.airlines; changed.push("airlines"); }
  if (next.tripType !== "ROUND_TRIP") next.returnDate = null;
  if (next.returnDate && next.departDate && next.returnDate < next.departDate) next.returnDate = null;

  const ask: RequiredField[] = [];
  if (!next.origin) ask.push("origin");
  if (!next.destination || next.destination === next.origin) ask.push("destination");
  // The date is essential: if the sentence didn't say one, ask rather than
  // silently searching whatever date was already in the form.
  if (!parsed.departDate) ask.push("departDate");
  if (next.tripType === "ROUND_TRIP" && !next.returnDate) ask.push("returnDate");
  if (next.tripType === "MULTI_CITY") {
    next.nextLegs.forEach((l, i) => {
      if (!l.destination) ask.push(`nextDest${i}`);
      if (!l.date) ask.push(`nextDate${i}`);
    });
  }
  return { request: next, parsed, changed, ask };
}
