import { AIRPORT_ALIASES, AIRPORT_NAMES_BY_LENGTH } from "./aliases";
import { spellOutAnambra } from "./anambra";
import { lagosDateString } from "../deposits/lagosDate";
import { comingDay, comingDayMonth, isoOf, MONTH_WORD, monthOf, plusDays } from "./travelDate";

export interface ParsedQuery {
  origin: string | null;
  destination: string | null;
  date: string | null;
  confidence: "high" | "low";
  isRoundTrip: boolean;
  returnDate: string | null;
  needsReturnDate: boolean;
}

const WEEKDAYS = ["sun(?:day)?", "mon(?:day)?", "tue(?:s(?:day)?)?", "wed(?:nesday)?", "thu(?:r(?:s(?:day)?)?)?", "fri(?:day)?", "sat(?:urday)?"];

const ROUND_TRIP_PATTERN = /\breturn(?:ing)?\b|\bround[\s-]?trip\b|\bgoing\s+and\s+coming\b|\bback\s+on\b/;

export function parseFlightQuery(rawText: string): ParsedQuery {
  // ANA and CHE are Anambra: "ANA ABV 03 JAN" (TDIS, 2026-12-21 and 24).
  const text = spellOutAnambra(rawText).toLowerCase().replace(/\s+/g, " ").trim();

  const { origin, destination, confidence } = extractRoute(text);

  const roundTripMatch = text.match(ROUND_TRIP_PATTERN);
  const isRoundTrip = !!roundTripMatch;

  if (!isRoundTrip) {
    const date = extractDate(text, null);
    return { origin, destination, date, confidence, isRoundTrip: false, returnDate: null, needsReturnDate: false };
  }

  const splitAt = roundTripMatch.index ?? text.length;
  const beforeText = text.slice(0, splitAt);
  const afterText = text.slice(splitAt);

  const outboundDate = extractDate(beforeText, null);
  const returnDate = extractDate(afterText, outboundDate);

  return {
    origin,
    destination,
    date: outboundDate,
    confidence,
    isRoundTrip: true,
    returnDate,
    needsReturnDate: !returnDate,
  };
}

function extractRoute(text: string): { origin: string | null; destination: string | null; confidence: "high" | "low" } {
  const fromToMatch = text.match(/from\s+([a-z\s-]+?)\s+to\s+([a-z\s-]+?)(?:\s|$|\d|,|\.)/);
  if (fromToMatch) {
    const origin = matchAirport(fromToMatch[1]);
    const destination = matchAirport(fromToMatch[2]);
    if (origin && destination) return { origin, destination, confidence: "high" };
  }

  const toMatch = text.match(/\b([a-z\s-]+?)\s+to\s+([a-z\s-]+?)(?:\s|$|\d|,|\.)/);
  if (toMatch) {
    const origin = matchAirport(toMatch[1]);
    const destination = matchAirport(toMatch[2]);
    if (origin && destination) return { origin, destination, confidence: "high" };
  }

  const dashSlashMatch = text.match(/\b([a-z]+)\s*[-/]\s*([a-z]+)\b/);
  if (dashSlashMatch) {
    const origin = matchAirport(dashSlashMatch[1]);
    const destination = matchAirport(dashSlashMatch[2]);
    if (origin && destination) return { origin, destination, confidence: "high" };
  }

  const matches: { index: number; code: string }[] = [];
  for (const name of AIRPORT_NAMES_BY_LENGTH) {
    const regex = new RegExp(`\\b${name.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}\\b`, "g");
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      matches.push({ index: m.index, code: AIRPORT_ALIASES[name] });
    }
  }
  matches.sort((a, b) => a.index - b.index);
  const deduped: { index: number; code: string }[] = [];
  for (const m of matches) {
    if (!deduped.some((d) => Math.abs(d.index - m.index) < 2)) deduped.push(m);
  }

  if (deduped.length >= 2) {
    return { origin: deduped[0].code, destination: deduped[1].code, confidence: "low" };
  }
  if (deduped.length === 1) {
    return { origin: deduped[0].code, destination: null, confidence: "low" };
  }
  return { origin: null, destination: null, confidence: "low" };
}

function matchAirport(fragment: string): string | null {
  const cleaned = fragment.trim();
  if (!cleaned) return null;

  const found: { index: number; code: string }[] = [];
  for (const name of AIRPORT_NAMES_BY_LENGTH) {
    const idx = cleaned.lastIndexOf(name);
    if (idx === -1) continue;
    const before = cleaned[idx - 1];
    const after = cleaned[idx + name.length];
    const boundaryOk = (before === undefined || /\s/.test(before)) && (after === undefined || /\s/.test(after));
    if (boundaryOk) found.push({ index: idx, code: AIRPORT_ALIASES[name] });
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.index - b.index);
  return found[found.length - 1].code;
}

const DAY_MONTH = new RegExp(`\\b(\\d{1,2})\\s*(?:st|nd|rd|th)?[\\s,.-]*(?:of\\s+)?(${MONTH_WORD})(?:[\\s,-]*(20\\d{2})\\b)?`);
const MONTH_DAY = new RegExp(`\\b(${MONTH_WORD})[\\s,.-]*(\\d{1,2})(?:st|nd|rd|th)?\\b(?:[\\s,]*(20\\d{2})\\b)?`);
const BIRTH_YEAR = /\b(19\d{2})\b/;

/** refDate: the outbound date, which a return without a month is counted from. */
function extractDate(text: string, refDate: string | null): string | null {
  const today = lagosDateString();
  const from = refDate ?? today;

  if (/\b(?:next\s+(?:tomm?orr?ow|tmrw?)|day\s+after\s+tomm?orr?ow)\b/.test(text)) return plusDays(today, 2);
  if (/\b(?:today|tonight)\b/.test(text)) return today;
  if (/\b(?:tomm?orr?ow|tmrw?|tmw|2moro|2morrow)\b/.test(text)) return plusDays(today, 1);

  const iso = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // "26 dec", "26th of dec", "26dec", "dec 26", with or without the year.
  const dayMonth = text.match(DAY_MONTH);
  const monthDay = dayMonth ? null : text.match(MONTH_DAY);
  if (dayMonth || monthDay) {
    const day = Number(dayMonth ? dayMonth[1] : monthDay![2]);
    const month = monthOf(dayMonth ? dayMonth[2] : monthDay![1]);
    const year = (dayMonth ?? monthDay)![3] ?? BIRTH_YEAR.exec(text)?.[1];
    return year ? isoOf(Number(year), month, day) : comingDayMonth(day, month, today);
  }

  for (let i = 0; i < WEEKDAYS.length; i++) {
    if (new RegExp(`\\b${WEEKDAYS[i]}\\b`).test(text)) return nextWeekday(from, i);
  }

  const numeric = text.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?\b/) ?? text.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      if (numeric[3]) return isoOf(Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]), month, day);
      return comingDayMonth(day, month, today);
    }
  }

  // A day on its own: "26th" first, else a number that isn't a time or a count of people.
  const bareDay = text.match(/\b(\d{1,2})\s*(?:st|nd|rd|th)\b/) ?? text.match(/(?:^|[^\d:.,])(\d{1,2})(?![:.,]?\d|\s*(?:am|pm|a\.m|p\.m|hrs?|hours?|pax|passengers?|persons?|people|adults?|child|children|infants?)\b)\b/);
  if (bareDay) {
    const day = Number(bareDay[1]);
    if (day >= 1 && day <= 31) return comingDay(day, from);
  }

  return null;
}

function nextWeekday(from: string, targetDay: number): string {
  const diff = (targetDay - new Date(`${from}T00:00:00Z`).getUTCDay() + 7) % 7;
  return plusDays(from, diff === 0 ? 7 : diff);
}
