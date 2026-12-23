import { SEARCH_ONLY_MODE } from "./config";
import { AIRLINE_NAMES, airlinesNamedIn, findAirlineNames } from "../../src/flights/lib/airlines";
import { askAssistant, askReturnLeg, type ReturnLegFollowUp } from "./assistantClient";
import { mentionsBot, stripTrigger } from "./messageHandler";
import type { IncomingMessage, MessageSender } from "./messageHandler";
import { replyText } from "./monitoring";

// Search-only mode (BOT_MODE=search-only on this WhatsApp number's
// deployment). The bot does ONE thing: flight search.
//   - Groups: only on request — a message starting with "Q" ("Q Abuja to
//     Lagos tomorrow"), a bare "Q" replying to a message (that message is
//     searched), or a message tagging the bot. Everything else is ignored
//     silently, route or not.
//   - Private chats: the same rule as groups (Q, a tag, or the answer to
//     a question the bot just asked); anything else gets no reply.
//   - The assistant is called with searchOnly, so holds, balance syncs,
//     sales reports, settings and small talk get a fixed "search only"
//     reply instead of being acted on.
//   - Images, deposit tracking, balance updates, Help Center: not handled.
export { SEARCH_ONLY_MODE };

// Canonical airport code for each name/code people type. Nigerian
// airports plus common international destinations.
const PLACE_NAMES: Record<string, string> = {
  lagos: "LOS", abuja: "ABV", "port harcourt": "PHC", "portharcourt": "PHC", ph: "PHC", phc: "PHC",
  kano: "KAN", enugu: "ENU", calabar: "CBQ", ilorin: "ILR", jos: "JOS", maiduguri: "MIU",
  owerri: "QOW", imo: "QOW", sokoto: "SKO", benin: "BNI", akure: "AKR", yola: "YOL",
  asaba: "ABB", kaduna: "KAD", gombe: "GMO", ibadan: "IBA", uyo: "QUO", "akwa ibom": "QUO",
  warri: "QRW", katsina: "DKA", bauchi: "BCU", minna: "MXJ", yenagoa: "BIA", bayelsa: "BIA",
  ekiti: "EKK", anambra: "ANA", zaria: "ZAR", accra: "ACC",
  london: "LON", heathrow: "LHR", gatwick: "LGW", dubai: "DXB", doha: "DOH", jeddah: "JED",
  medina: "MED", madinah: "MED", istanbul: "IST", cairo: "CAI", "addis ababa": "ADD", addis: "ADD",
  nairobi: "NBO", riyadh: "RUH", johannesburg: "JNB", joburg: "JNB", paris: "CDG",
  amsterdam: "AMS", frankfurt: "FRA", "new york": "JFK", houston: "IAH", atlanta: "ATL",
  toronto: "YYZ", manchester: "MAN", birmingham: "BHX", dakar: "DKR", abidjan: "ABJ",
  banjul: "BJL", freetown: "FNA", monrovia: "ROB", douala: "DLA", kigali: "KGL",
  casablanca: "CMN", lome: "LFW", cotonou: "COO", "sao tome": "TMS", washington: "IAD",
  "cape town": "CPT", mumbai: "BOM", "new delhi": "DEL", delhi: "DEL", beijing: "PEK",
  guangzhou: "CAN", "kuala lumpur": "KUL",
};

// Airports that belong to the same city count as ONE place, so "London
// Heathrow tomorrow" isn't mistaken for a two-place route.
const SAME_CITY: Record<string, string> = { LHR: "LON", LGW: "LON", LCY: "LON" };
const cityOf = (code: string) => SAME_CITY[code] ?? code;

// Codes that are safe to match in any case ("abv los", "ABV-LOS").
const CODES_ANY_CASE = new Set([
  "LOS", "ABV", "PHC", "KAN", "ENU", "CBQ", "ILR", "MIU", "QOW", "SKO", "BNI", "AKR", "YOL",
  "ABB", "KAD", "GMO", "QUO", "QRW", "DKA", "BCU", "MXJ", "BIA", "EKK",
  "LHR", "LGW", "DXB", "IST", "NBO", "RUH", "JNB", "CDG", "AMS", "FRA", "JFK",
  "IAH", "ATL", "YYZ", "BHX", "DKR", "ABJ", "BJL", "FNA", "DLA", "KGL", "CMN", "LFW",
  "COO", "IAD", "CPT", "BOM", "PEK", "KUL",
]);
// Codes that are also ordinary English words — only matched when typed in
// capitals ("MAN", "ADD", "MED", "CAN", "ACC", ...).
const CODES_UPPERCASE_ONLY = new Set(["ROB", "ANA", "DOH", "JED", "DEL", "MAN", "ADD", "MED", "CAI", "ACC", "CAN", "TMS", "ZAR", "IBA", "JOS", "LCY"]);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NAME_PATTERN = new RegExp(
  `\\b(${Object.keys(PLACE_NAMES)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join("|")})\\b`,
  "gi"
);

/** "AbvLos" is "Abv Los": two airport codes typed as one word (TDIS, 2026-12-20). */
function splitJoinedCodes(text: string): string {
  return text.replace(/\b([A-Za-z]{3})([A-Za-z]{3})\b/g, (word, a: string, b: string) =>
    CODES_ANY_CASE.has(a.toUpperCase()) && CODES_ANY_CASE.has(b.toUpperCase()) ? `${a} ${b}` : word
  );
}

function placesIn(raw: string): Set<string> {
  const text = splitJoinedCodes(raw);
  const found = new Set<string>();
  for (const m of text.matchAll(NAME_PATTERN)) found.add(cityOf(PLACE_NAMES[m[1].toLowerCase()]));
  for (const m of text.matchAll(/\b([A-Za-z]{3})\b/g)) {
    const word = m[1];
    const upper = word.toUpperCase();
    if (CODES_ANY_CASE.has(upper) || (CODES_UPPERCASE_ONLY.has(upper) && word === upper)) found.add(cityOf(upper));
  }
  return found;
}

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAYS = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DATE_PATTERNS: RegExp[] = [
  /\b(today|tonight|tomorrow|tmr|tmrw|tomoro|tommorow|tomorow|2moro|2mrw|next\s+tomorrow|day\s+after\s+tomorrow|this\s+weekend|next\s+week(?:end)?)\b/i,
  new RegExp(`\\b(?:this|next|coming)?\\s*(?:${WEEKDAYS})\\b`, "i"),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?(?:${MONTHS})\\b`, "i"),
  new RegExp(`\\b(?:${MONTHS})\\.?\\s*\\d{1,2}(?:st|nd|rd|th)?\\b`, "i"),
  /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/,
  /\b\d{4}-\d{2}-\d{2}\b/,
  /\b(?:on\s+the\s+)?\d{1,2}(?:st|nd|rd|th)\b/i,
];

function hasDate(text: string): boolean {
  return DATE_PATTERNS.some((p) => p.test(text));
}

// "Today or tomorrow", "22nd and 23rd", "any day between 21st to 23rd": the
// customer takes any of these days. The site searches one date at a time, so
// each day is its own search (TDIS, 2026-12-20).
const DAY_WORD = `(?:today|tonight|tomorrow|tmrw?|tomoro|tommorow|tomorow|2moro|2mrw|next\\s+tomorrow|(?:(?:this|next|coming)\\s+)?(?:${WEEKDAYS}))`;
// "21", "21st", "21st of Dec", "Dec 21", "Monday 21st"; whether a bare number is a day is decided in daysIn.
const DAY_NUMBER = `(?:(?:${WEEKDAYS}),?\\s+)?(?:(?:${MONTHS})\\.?\\s*)?(?<![\\d:/.])\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:of\\s+)?(?:${MONTHS}))?`;
const ONE_DAY = `(?:${DAY_NUMBER}|${DAY_WORD})`;
const NOT_A_TIME = "\\b(?!\\s*(?:am|pm|a\\.m|p\\.m|o'?clock|[:./-]\\d))";
const ANY_DAY = "any\\s*(?:day|date|time)\\s+(?:from\\s+|between\\s+|within\\s+|of\\s+)?(?:the\\s+)?";
const DAY_RANGE = new RegExp(`\\b(${ANY_DAY}|(?:between|from|within)\\s+(?:the\\s+)?)?(${ONE_DAY})\\s*(to|till?|until|through|and|-|–|—)\\s*(?:the\\s+)?(${ONE_DAY})${NOT_A_TIME}`, "gi");
const DAY_LIST = new RegExp(`\\b(?:${ANY_DAY}|either\\s+)?(?:${[DAY_WORD, DAY_NUMBER].map((d) => `${d}(?:\\s*,\\s*${d})*\\s*,?\\s*(?:\\bor\\b|\\band\\b|&|/)\\s*(?:the\\s+)?${d}`).join("|")})${NOT_A_TIME}`, "gi");
const RETURN_TRIP = /\b(?:return(?:ing)?|round\s*trip|back)\b/i;
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_MS = 24 * 60 * 60_000;
export const MAX_DAYS = 5; // of a range, searched one after the other

interface DayPart { text: string; word: boolean; day: number; month: number | null; monthText: string | null; ordinal: boolean }
function dayPart(text: string): DayPart {
  const number = text.match(/\d{1,2}(?=\s*(?:st|nd|rd|th|\D|$))/);
  const monthText = text.match(new RegExp(`(?:^|[^a-z])(${MONTHS})\\b`, "i"))?.[1] ?? null;
  const word = !number || /^2m/i.test(text);
  return { text, word, day: word ? 0 : Number(number![0]), month: monthText ? MONTH_KEYS.indexOf(monthText.slice(0, 3).toLowerCase()) : null, monthText, ordinal: /\d(?:st|nd|rd|th)/i.test(text) };
}

/** Midnight of the day a word means, on or after `from`; null when it isn't clear ("next Friday"). */
function wordDate(text: string, today: number, from: number): number | null {
  const t = text.toLowerCase();
  if (/^to(?:day|night)/.test(t)) return today;
  if (/^next\s+tom/.test(t)) return today + 2 * DAY_MS;
  if (/^(?:tom|tmr|2m)/.test(t)) return today + DAY_MS;
  if (/^next/.test(t)) return null;
  const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(t.replace(/^(?:this|coming)\s+/, "").slice(0, 3));
  return weekday < 0 ? null : from + ((weekday - new Date(from).getUTCDay() + 7) % 7) * DAY_MS;
}

/** First and last day of a range, never before today; null when unclear. */
function rangeDates(a: DayPart, b: DayPart, now: number): [number, number] | null {
  const lagos = new Date(now + 60 * 60_000);
  const year = lagos.getUTCFullYear();
  const today = Date.UTC(year, lagos.getUTCMonth(), lagos.getUTCDate());
  let start: number | null;
  let end: number | null;
  if (b.word) {
    // "21st to Friday" isn't clear.
    start = a.word ? wordDate(a.text, today, today) : null;
    end = start === null ? null : wordDate(b.text, today, start);
  } else {
    const from = a.word ? wordDate(a.text, today, today) : null;
    if (a.word && from === null) return null;
    const firstDay = from === null ? a.day : new Date(from).getUTCDate();
    const later = b.day < firstDay ? 1 : 0;
    const endMonth = b.month ?? (a.month !== null ? a.month + later : from !== null ? new Date(from).getUTCMonth() + later : lagos.getUTCMonth() + (b.day < lagos.getUTCDate() ? 1 : 0));
    end = Date.UTC(year, endMonth, b.day);
    if (end < today) end = Date.UTC(year + 1, endMonth, b.day);
    const startMonth = a.month ?? endMonth - later;
    const endYear = endMonth > 11 ? new Date(end).getUTCFullYear() - 1 : new Date(end).getUTCFullYear();
    start = from ?? Date.UTC(endYear, startMonth, a.day);
    if (start > end) start = Date.UTC(endYear - 1, startMonth, a.day);
  }
  if (start === null || end === null) return null;
  start = Math.max(start, today);
  return end > start && end - start <= 14 * DAY_MS ? [start, end] : null;
}

interface Days { text: string; days: string[]; more: boolean }

/** The days a text offers ("21st to 23rd", "22 or 23 Dec"); null when it names one, or none clearly. */
function daysIn(text: string, now: number): Days | null {
  for (const m of text.matchAll(DAY_RANGE)) {
    const [whole, lead = "", first, joiner] = m;
    if (/^and$/i.test(joiner) && !/between|any/i.test(lead)) continue; // "22nd and 23rd" is a list
    const a = dayPart(first);
    const b = dayPart(m[4]);
    // "7 - 9", "2 to 3 adults": numbers alone aren't days.
    if (!a.word && !b.word && !a.monthText && !b.monthText && !a.ordinal && !b.ordinal && !/any\s*(?:day|date)/i.test(lead)) continue;
    const range = rangeDates(a, b, now);
    if (!range) continue;
    const days: string[] = [];
    for (let d = range[0]; d <= range[1] && days.length < MAX_DAYS; d += DAY_MS) {
      const key = MONTH_KEYS[new Date(d).getUTCMonth()];
      days.push(`${new Date(d).getUTCDate()} ${key[0].toUpperCase()}${key.slice(1)}`);
    }
    return { text: whole, days, more: range[1] - range[0] >= MAX_DAYS * DAY_MS };
  }
  for (const m of text.matchAll(DAY_LIST)) {
    const parts = [...m[0].matchAll(new RegExp(`\\b${ONE_DAY}\\b`, "gi"))].map((p) => dayPart(p[0]));
    if (parts.length < 2 || parts.length > MAX_DAYS) continue;
    if (parts.every((p) => p.word)) return { text: m[0], days: parts.map((p) => p.text), more: false };
    if (!parts.some((p) => p.monthText || p.ordinal)) continue;
    if (!parts.some((p) => p.monthText) && /\d\s*\//.test(m[0])) continue;
    // "22 or 23 Dec", "Dec 22 or 23": the month is for both.
    const days = parts.map((p, i) => {
      const month = p.monthText ?? parts.slice(i).find((q) => q.monthText)?.monthText ?? parts.slice(0, i).reverse().find((q) => q.monthText)?.monthText;
      return month && !p.monthText ? `${p.text} ${month}` : p.text;
    });
    return { text: m[0], days, more: false };
  }
  return null;
}

// What a reply changed comes after one of these lines, and replaces the dates before it.
const CHANGES_LINE = /\n\n(?:Search it again with these changes|With these changes|More details for it)[^\n]*\n/;

/** The same request once per day when it offers several; otherwise just itself. `more`: the range went on. */
export function perDay(message: string, now = Date.now()): { day: string | null; message: string; more?: boolean }[] {
  const asIs = [{ day: null, message }];
  const cut = message.match(CHANGES_LINE);
  const at = cut ? cut.index! + cut[0].length : 0;
  let head = message.slice(0, at);
  let body = message.slice(at);
  let found = daysIn(body, now);
  if (!found && cut) {
    [head, body] = ["", message];
    found = daysIn(body, now);
  }
  if (!found) return asIs;
  const { text, days, more } = found;
  // Any other date or a return trip: which day belongs to which leg isn't clear, so the site asks.
  const rest = body.replace(text, " ").replace(/\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?\s*-\s*\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/gi, " ").replace(/\b\d{1,2}\.\d{2}\s*(?:am|pm)\b/gi, " ");
  if (hasDate(rest) || RETURN_TRIP.test(head + rest)) return asIs;
  return days.map((day, i) => ({ day, message: head + body.replace(text, () => day), ...(more && i === days.length - 1 ? { more } : {}) }));
}

/** A new date settles "today or tomorrow", so the earlier request loses both. */
function settleDay(earlier: string, changes: string): string {
  const offered = hasDate(changes) ? daysIn(earlier, Date.now()) : null;
  return offered ? earlier.replace(offered.text, " ").replace(/[ \t]+/g, " ").trim() : earlier;
}

// A known place joined to ANY other place by "to" / "-" / "→" counts as a
// route too, so destinations missing from the list above still work
// ("Abuja to SEZ", "ABV-SEZ", "Lagos to Seychelles"). Ordinary words after
// "to" ("Lagos to see the client") don't count.
const KNOWN_PLACE_ALT = [
  ...Object.keys(PLACE_NAMES).map(escapeRegex),
  ...Array.from(CODES_ANY_CASE),
].sort((a, b) => b.length - a.length).join("|");
const CONNECTOR = "(?:\\s+to\\s+|\\s*(?:-|–|—|→|>|/)\\s*)";
const KNOWN_THEN_OTHER = new RegExp(`\\b(?:${KNOWN_PLACE_ALT})${CONNECTOR}([A-Za-z]{3,})\\b`, "gi");
// Unknown place BEFORE a known one: "SEZ-ABV" anywhere, but "X to Abuja"
// only at the start of the message or after "from" — otherwise ordinary
// sentences ("send the report to Abuja") would look like routes.
const OTHER_DASH_KNOWN = new RegExp(`\\b([A-Za-z]{3,})\\s*(?:-|–|—|→|>|/)\\s*(?:${KNOWN_PLACE_ALT})\\b`, "gi");
const OTHER_TO_KNOWN = new RegExp(`(?:^\\s*|\\bfrom\\s+)([A-Za-z]{3,})\\s+to\\s+(?:${KNOWN_PLACE_ALT})\\b`, "gi");
const NOT_A_PLACE = new Set([
  "the", "see", "meet", "met", "get", "got", "buy", "pick", "come", "go", "going", "check", "send", "sent", "call",
  "work", "office", "church", "school", "home", "airport", "bank", "market", "hotel", "visit", "attend", "travel",
  "fly", "and", "with", "from", "for", "you", "your", "our", "them", "him", "her", "this", "that", "there", "here",
  "today", "tomorrow", "tonight", "flight", "flights", "price", "fare", "fares", "ticket", "tickets", "which", "what",
  "when", "who", "how", "please", "pls", "abeg", "oga", "boss", "sir", "madam",
]);

function hasOpenRoute(text: string): boolean {
  for (const re of [KNOWN_THEN_OTHER, OTHER_DASH_KNOWN, OTHER_TO_KNOWN]) {
    for (const m of text.matchAll(re)) {
      if (!NOT_A_PLACE.has(m[1].toLowerCase())) return true;
    }
  }
  return false;
}

// Route + a date = a flight search request.
export function looksLikeFlightSearch(text: string): boolean {
  if (!hasDate(text)) return false;
  return placesIn(text).size >= 2 || hasOpenRoute(text);
}

// "Q ..." asks for a quote in a group; a bare "Q" replying to a message
// asks for a quote on that message.
export function isQuoteTrigger(text: string): boolean {
  return /^\s*q(?:\s*[:,.\-]\s*|\s+)\S/i.test(text);
}
export function isBareQuoteTrigger(text: string): boolean {
  return /^\s*q\s*[.!]?\s*$/i.test(text);
}
export function stripQuoteTrigger(text: string): string {
  return text.replace(/^\s*q(?:\s*[:,.\-]\s*|\s+)/i, "").trim();
}

// "Q crane ..." / "Q Air Peace crane ..." (TDIS, 2026-12-23): a normal Q, but
// from the Crane airlines' own sites only (Air Peace, Arik, Aero, Ibom), signed
// in, so it never comes back as a link. The word is taken out and the rest is
// read as any Q; the mark travels with the request, through a question too.
const CRANE_WORD = /(?:\b(?:on|from)\s+)?\bcranes?\b(?:\s+(?:web)?(?:sites?|airlines?|portals?)\b)?(?:\s*[:,.\-](?=\s|$))?/i;
export const CRANE_MARK = "[crane sites]";
export function takeCraneWord(text: string): { text: string; crane: boolean } {
  if (!CRANE_WORD.test(text)) return { text, crane: false };
  return { text: text.replace(CRANE_WORD, " ").replace(/[ \t]+/g, " ").trim(), crane: true };
}

function isBookingRequest(text: string): boolean {
  return /^\s*m?b(?:\s*[:,.\-]\s*|\s+)\S/i.test(text);
}

/**
 * The quote for a request a Q replies to (TDIS, 2026-12-18): its route, date
 * and time, never its names or contacts. Bare Q: the airline the request
 * names, else every airline. "Q all": every airline, every cabin. "Q ValueJet": that
 * airline. Anything else in the Q (a date, a time) replaces the request's.
 */
export function quoteOfRequest(request: string, q: string): string {
  const qAll = /^\s*all\b/i.test(q);
  const qAirlines = airlinesNamedIn(q);
  const body = request.replace(/^\s*m?b(?:\s*[:,.\-]\s*|\s+)/i, "");
  const ownAirlines = airlinesNamedIn(body);
  const keepOwn = !qAll && qAirlines.length === 0 && ownAirlines.length > 0;
  const trip = (keepOwn ? body : findAirlineNames(body).rest)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
    .replace(/\+?\d[\d\s-]{8,}\d/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  const changes = findAirlineNames(q.replace(/^\s*all\b/i, "")).rest.replace(/[ \t]+/g, " ").trim();
  const on = qAirlines.length ? `on ${qAirlines.map((id) => AIRLINE_NAMES[id] ?? id).join(" and ")}` : keepOwn ? "on the airline it names" : "on every airline";
  return [
    `Quote this trip ${on} (route, date and time only; ignore any names and contacts):`,
    // "all cabins" is what the site's requestedCabins() looks for (TDIS, 2026-12-19).
    ...(qAll ? ["Show all cabins."] : []),
    settleDay(trip, changes),
    ...(changes ? ["", "With these changes (they replace the trip's details):", changes] : []),
  ].join("\n");
}

/** A message a Q can quote: a B, or anything naming a place or a date. */
function isRequestToQuote(text: string): boolean {
  return isBookingRequest(text) || (!isQuoteTrigger(text) && (placesIn(text).size > 0 || hasOpenRoute(text) || looksLikeFlightSearch(text)));
}

/** An earlier request (or quote) to search again, with a reply's changes replacing its details. */
export function withChanges(earlier: string, changes: string): string {
  return `Earlier request:\n${settleDay(earlier, changes)}\n\nSearch it again with these changes (they replace the earlier details; keep everything else as it was):\n${changes}`;
}

/** What a group message asks to be quoted, or null when it doesn't ask. */
export function groupQuoteRequest(text: string, quotedText: string | undefined, tagged: boolean): string | null {
  // Q replying to a request (a B, or a customer's message with names and a
  // phone number): its route, date and time only (TDIS, 2026-12-18).
  const quotedReq = quotedText?.trim() ?? "";
  // A bare Q on a plain route (no B, names or contacts) is that message as it is.
  const plain = !isBookingRequest(quotedReq) && !HAS_CONTACT.test(quotedReq);
  if (quotedReq && isRequestToQuote(quotedReq) && (isQuoteTrigger(text) || (isBareQuoteTrigger(text) && !plain))) {
    return quoteOfRequest(quotedReq, isBareQuoteTrigger(text) ? "" : stripQuoteTrigger(text));
  }
  if (isBareQuoteTrigger(text)) return quotedText?.trim() ? stripQuoteTrigger(quotedText) || quotedText.trim() : null;
  if (isQuoteTrigger(text)) {
    // "Q 22 Dec" replying to an earlier request or quote (TDIS, 2026-12-15):
    // that request again, with the reply's details replacing its own.
    const changes = stripQuoteTrigger(text);
    const quoted = quotedText?.trim() ?? "";
    const earlier = isQuoteTrigger(quoted) ? stripQuoteTrigger(quoted) : quoted;
    if (earlier && (isQuoteTrigger(quoted) || looksLikeFlightSearch(earlier))) return withChanges(earlier, changes);
    return changes;
  }
  // Just the changes replying to an earlier "Q ..." (no Q needed, as for B):
  // only when they carry a date, time or route, so "thanks" stays quiet.
  const quoted = quotedText?.trim() ?? "";
  if (!tagged && isQuoteTrigger(quoted) && hasChangeDetails(text)) return withChanges(stripQuoteTrigger(quoted), text.trim());
  if (tagged) return stripTrigger(text);
  return null;
}

/** A date, a time or a place: a reply that changes a request, not chatter. */
export function hasChangeDetails(text: string): boolean {
  return hasDate(text) || placesIn(text).size > 0 || hasOpenRoute(text) || /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/i.test(text);
}

function keepTyping(setTyping: () => Promise<void>): () => void {
  setTyping().catch(() => {});
  const timer = setInterval(() => setTyping().catch(() => {}), 8_000);
  return () => clearInterval(timer);
}

// The bot asked this person something about their request ("Which
// date?"): their next message with a date, time or place in it, within
// FOLLOW_UP_WINDOW_MS, is the answer and needs no "Q". Staff chatter
// ("Checking...") and another customer's details are not answers (TDIS,
// 2026-12-20). The request is kept, because the site remembers nothing
// between search-only messages. One answer per question; a further question
// opens it again.
const FOLLOW_UP_WINDOW_MS = 15 * 60_000;
const awaitingAnswer = new Map<string, { until: number; request: string }>();
const followUpKey = (msg: IncomingMessage) => `${msg.chatId}|${msg.senderId ?? msg.chatId}`;

const HAS_CONTACT = /[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{8,}\d/;

function takeFollowUp(msg: IncomingMessage, now: number): string | null {
  const key = followUpKey(msg);
  const waiting = awaitingAnswer.get(key);
  if (!waiting) return null;
  if (waiting.until <= now) {
    awaitingAnswer.delete(key);
    return null;
  }
  const answer = msg.text.trim();
  if (!hasChangeDetails(answer) || isBookingRequest(answer) || HAS_CONTACT.test(answer)) return null;
  awaitingAnswer.delete(key);
  return `Flight request:\n${settleDay(waiting.request, answer)}\n\nMore details for it (they complete or replace the ones above):\n${answer}`;
}

/**
 * After a reply: a question (no prices, ends asking something) about `request`
 * waits for this person's answer. True when it is waiting.
 */
export function noteBotQuestion(msg: IncomingMessage, request: string, reply: string, isFlightSearch: boolean, now = Date.now()): boolean {
  const key = followUpKey(msg);
  const asking = !isFlightSearch && reply.trim().slice(-300).includes("?");
  if (asking) awaitingAnswer.set(key, { until: now + FOLLOW_UP_WINDOW_MS, request });
  else awaitingAnswer.delete(key);
  return asking;
}

// Which text to search, or null to stay silent. Groups AND private chats
// answer only on Q, a tag, or the answer to a question the bot just asked
// this person (TDIS, 2026-12-14: no automatic replies to "Hello" etc.).
export function quoteRequestFor(msg: IncomingMessage, tagged: boolean, now = Date.now()): string | null {
  // "Q USF ..." goes to the control room only (booking desk), never answered here.
  if (/^\s*(?:q|quote)\s*[:,.\-]?\s*usf\b/i.test(msg.text)) return null;
  // "crane" counts in the Q itself, or in the Q it replies to.
  const own = isQuoteTrigger(msg.text) || tagged ? takeCraneWord(msg.text) : { text: msg.text, crane: false };
  const quoted = isQuoteTrigger(msg.quotedText ?? "") ? takeCraneWord(msg.quotedText!) : { text: msg.quotedText, crane: false };
  const asked = groupQuoteRequest(own.text, quoted.text, tagged);
  if (asked !== null) {
    awaitingAnswer.delete(followUpKey(msg));
    return own.crane || quoted.crane ? `${CRANE_MARK}\n${asked}` : asked;
  }
  return takeFollowUp(msg, now);
}

export async function handleSearchOnlyMessage(msg: IncomingMessage, sender: MessageSender): Promise<void> {
  const tagged = mentionsBot(msg.text);
  const asked = quoteRequestFor(msg, tagged);
  if (asked === null) {
    // Only Q, a tag or an answer to the bot's question gets a reply, so
    // greetings, chatter and booking details are left alone.
    sender.markInbound?.("IGNORED", msg.isGroup ? "group_no_q" : "private_no_q");
    return;
  }
  const crane = asked.includes(CRANE_MARK);
  const message = splitJoinedCodes(asked.replace(CRANE_MARK, "")).trim();
  if (!message) {
    sender.markInbound?.("IGNORED", "empty_after_mention");
    return;
  }

  const isSearch = looksLikeFlightSearch(message);
  console.log(`[search-only] tagged=${tagged} crane=${crane} routeAndDate=${isSearch} places=${[...placesIn(message)].join("/") || "-"} date=${hasDate(message)}`);

  const reply = (text: string) =>
    sender.sendText(msg.chatId, text).catch((err) => console.error(`[whatsapp] reply failed for chat ${msg.chatId}:`, err));

  // One search at a time per chat: a group shares one conversation memory,
  // so two searches running together could mix up each other's route and
  // date. Later ones wait their turn; the same message sent again while it
  // is still waiting or running is ignored; past MAX_QUEUED_PER_CHAT the
  // sender is asked to resend in a minute.
  const queue = chatQueues.get(msg.chatId) ?? { tail: Promise.resolve(), size: 0, texts: new Set<string>() };
  chatQueues.set(msg.chatId, queue);
  const textKey = `${crane ? CRANE_MARK : ""}${message}`.toLowerCase().replace(/\s+/g, " ").trim();
  if (queue.texts.has(textKey)) {
    console.log(`[search-only] duplicate of a search already in progress in ${msg.chatId}, ignored`);
    return;
  }
  if (queue.size >= MAX_QUEUED_PER_CHAT) {
    await reply(replyText("search.too_many_queued"));
    return;
  }
  const waitsBehind = queue.size;
  queue.size++;
  queue.texts.add(textKey);
  // Acknowledge now, even when it has to wait its turn.
  if (isSearch) await reply(waitsBehind > 0 ? replyText("search.ack_queued") : replyText("general.ack"));
  const turn = queue.tail.then(async () => {
    for (const { day, message: search, more } of perDay(message)) {
      const dayReply = day ? (text: string) => reply(`*${day[0].toUpperCase()}${day.slice(1)}*\n${text}`) : reply;
      // A question is about the whole request, so it is asked once, not per day.
      if (await runSearchOnly(msg, message, search, dayReply, sender, crane)) break;
      if (more) await reply(`I checked the first ${MAX_DAYS} days. For another day, reply *Q* with the date.`);
    }
  });
  queue.tail = turn.catch(() => {});
  try {
    await turn;
  } finally {
    queue.size--;
    queue.texts.delete(textKey);
    if (queue.size === 0) chatQueues.delete(msg.chatId);
  }
}

const MAX_QUEUED_PER_CHAT = 3;
const chatQueues = new Map<string, { tail: Promise<void>; size: number; texts: Set<string> }>();

/** Searches `message` (all of `request`, or one of its days). True when the bot asked a question instead. */
async function runSearchOnly(
  msg: IncomingMessage,
  request: string,
  message: string,
  reply: (text: string) => Promise<void>,
  sender: MessageSender,
  crane = false
): Promise<boolean> {
  const sessionKey = `whatsapp:${msg.chatId}`;
  let stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  let followUp: Awaited<ReturnType<typeof askAssistant>>["followUp"];
  try {
    // Round trips come back as two messages: the outbound quote now, then
    // the return quote from a second request (see askReturnLeg).
    const result = await askAssistant(sessionKey, msg.senderName, message, { searchOnly: true, splitRoundTrip: true, crane });
    stopTyping();
    const asked = noteBotQuestion(msg, crane ? `${CRANE_MARK}\n${request}` : request, result.reply, !!result.isFlightSearch);
    await reply(result.reply);
    if (asked) return true;
    followUp = result.followUp;
    sendWhenFree(sessionKey, msg, result.craneWaiting, reply);
  } catch (err) {
    stopTyping();
    console.error(`[whatsapp] search-only assistant call failed for chat ${msg.chatId}:`, err);
    sender.markInbound?.("FAILED", "assistant_error", err instanceof Error ? err.message : String(err));
    await reply(replyText("search.unreachable"));
    return false;
  }
  if (!followUp) return false;

  // The return leg: its own request and its own error message — the
  // outbound quote above is already sent whatever happens here.
  console.log(`[search-only] return leg ${followUp.origin}-${followUp.destination} ${followUp.date}`);
  stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  try {
    const returnReply = await askReturnLeg(sessionKey, msg.senderName, followUp, { searchOnly: true });
    stopTyping();
    await reply(returnReply.reply);
    sendWhenFree(sessionKey, msg, returnReply.craneWaiting, reply);
  } catch (err) {
    stopTyping();
    console.error(`[whatsapp] return-leg call failed for chat ${msg.chatId}:`, err);
    await reply(replyText("search.return_leg_failed", { origin: followUp.origin, destination: followUp.destination, date: followUp.date }));
  }
  return false;
}

// "Q crane" for an airline whose site was in use (a booking running on it): asked
// again until it is free, then its prices are sent to the chat that asked. In
// the background, so the chat's other quotes don't wait for it. Each ask waits
// up to 90 seconds at the site's end.
export const CRANE_GIVE_UP_MS = 10 * 60_000;
const CRANE_ASK_GAP_MS = 3_000;
const craneWaits = new Set<string>();

function sendWhenFree(sessionKey: string, msg: IncomingMessage, waiting: ReturnLegFollowUp[] | undefined, reply: (text: string) => Promise<void>): void {
  for (const leg of waiting ?? []) void waitForAirline(sessionKey, msg, leg, reply);
}

async function waitForAirline(sessionKey: string, msg: IncomingMessage, leg: ReturnLegFollowUp, reply: (text: string) => Promise<void>): Promise<void> {
  const airline = AIRLINE_NAMES[leg.waitingFor ?? ""] ?? leg.waitingFor ?? "that airline";
  const key = [msg.chatId, leg.waitingFor, leg.origin, leg.destination, leg.date, leg.message].join("|");
  if (craneWaits.has(key)) return; // already coming to this chat
  craneWaits.add(key);
  const startedAt = Date.now();
  console.log(`[search-only] crane: waiting for ${airline} ${leg.origin}-${leg.destination} ${leg.date}`);
  try {
    while (Date.now() - startedAt < CRANE_GIVE_UP_MS) {
      const answer = await askReturnLeg(sessionKey, msg.senderName, leg, { searchOnly: true }).catch((err) => {
        console.error(`[search-only] crane: ${airline} failed, trying again:`, err);
        return null;
      });
      if (answer && !answer.craneWaiting?.length) {
        console.log(`[search-only] crane: ${airline} answered after ${Math.round((Date.now() - startedAt) / 1000)}s`);
        await reply(answer.reply);
        return;
      }
      await new Promise((r) => setTimeout(r, answer ? CRANE_ASK_GAP_MS : 5 * CRANE_ASK_GAP_MS));
    }
    await reply(`${airline} ${leg.origin} → ${leg.destination} on ${leg.date}: the site is still in use, so I couldn't get the prices. Please send *Q crane ${airline}* again in a few minutes.`);
  } finally {
    craneWaits.delete(key);
  }
}
