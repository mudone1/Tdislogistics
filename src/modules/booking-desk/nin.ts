import type { BookingRequest } from "./bookingRequest";

// Overland asks for the last 6 digits of every passenger's NIN (TDIS,
// 2026-12-31). Staff write the whole 11 digits or only the last 6, with or
// without the word NIN; only the last 6 are kept. One that isn't there is
// asked for, never made up. The digits are taken out of the message before
// anything else reads it, so a NIN is never read as a phone number or a date,
// and never sent to the AI.

interface NinMark {
  at: number;
  end: number;
  last6: string | null; // null: marked NIN, but not 11 or 6 digits
}

const LABEL = String.raw`(?:\bn\.?i\.?n\b\.?|\bnational\s+(?:id(?:entity|entification)?)(?:\s+(?:number|no\.?))?\b)`;
const FILLER = String.raw`(?:[\s:.#=()*_-]|\b(?:number|no|num|is|last|six|6|digits?|slip)\b)*`;
const NUMBER = String.raw`(?:\d{4}[ -]\d{3}[ -]\d{4}|\d{3}[ -]\d{4}[ -]\d{4}|\d{3}[ -]\d{3}(?![ -]?\d)|\d+)`;
const BEFORE = new RegExp(`${LABEL}${FILLER}(${NUMBER})`, "giu"); // "NIN: 12345678901"
const AFTER = new RegExp(String.raw`(?<!\d)(\d{11}|\d{6})[ \t]*[(\[-]?[ \t]*${LABEL}\)?(?![ \t:.#=-]*\d)`, "giu"); // "345678 (NIN)"

/** The same length, so places in the text stay the same. */
const blank = (text: string, re: RegExp) => text.replace(re, (m) => m.replace(/[^\n]/g, " "));
const PHONE = /(?<!\d)(?:\+?234[\s-]?0?|0)[789][01](?:[\s-]?\d){8}(?!\d)/g;
const DATE = /(?<!\d)\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}(?!\d)/g;
const EMAIL = /\S+@\S+/g;
const MONEY = /(?:[₦#$]|\b(?:ngn|naira|amount|total|fare|price|paid|pay|pnr|ref)\b)[\s:.=-]*\d[\d,.]*/giu;

/** Whether the message is about Overland: only then is a number on its own a NIN. */
export const namesOverland = (text: string) => /\bover\s?-?lan\w{0,2}\b|\bof\s?-?1\d{3}\b/i.test(text);

export function ninMarks(text: string, overland: boolean, dates: (string | null | undefined)[] = []): NinMark[] {
  let left = blank(text, PHONE); // "NIN" left empty above a phone number
  const marks: NinMark[] = [];
  const take = (at: number, end: number, digits: string) => {
    marks.push({ at, end, last6: digits.length === 11 || digits.length === 6 ? digits.slice(-6) : null });
    left = left.slice(0, at) + left.slice(at, end).replace(/[^\n]/g, " ") + left.slice(end);
  };
  for (const m of [...left.matchAll(AFTER)]) take(m.index!, m.index! + m[0].length, m[1]!);
  for (const m of [...left.matchAll(BEFORE)]) take(m.index!, m.index! + m[0].length, m[1]!.replace(/\D/g, ""));
  if (overland) {
    for (const re of [EMAIL, DATE, MONEY]) left = blank(left, re);
    // "030127" may be the travel date.
    const written = new Set(dates.filter((d): d is string => !!d).flatMap((d) => { const [y, m, day] = d.slice(2).split("-"); return [`${day}${m}${y}`, `${y}${m}${day}`]; }));
    for (const m of [...left.matchAll(/(?<![\d+.,/:\p{L}]|\d[ -])(?:[1-9]\d{10}|\d{6})(?![\p{L}\d]|[.,/:]\d|[ -]\d)/gu)]) if (!written.has(m[0])) take(m.index!, m.index! + m[0].length, m[0]);
  }
  return marks.sort((a, b) => a.at - b.at);
}

/** The message without its NINs. */
export function withoutNins(text: string, overland = namesOverland(text), dates: (string | null | undefined)[] = []): string {
  let out = text;
  for (const m of ninMarks(text, overland, dates).reverse()) out = `${out.slice(0, m.at)}${out.slice(m.end)}`;
  return out;
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}']+/u).filter((w) => w.length > 1); // a hyphen parts two words: names are kept without them

/**
 * Each NIN given to its passenger: the one named on its line, else the only one
 * named since the NIN before it, else in the order of the names. A later NIN
 * replaces an earlier one. When it isn't clear whose a NIN is, nobody gets it
 * and it is asked for.
 */
export function fillNins(r: BookingRequest, text: string): BookingRequest {
  if (r.airline !== "OVERLAND" || r.passengers.length === 0) return r;
  const marks = ninMarks(text, true, [r.date, r.returnDate]).filter((m) => m.last6);
  if (marks.length === 0) return r;
  const names = r.passengers.map((p) => [...new Set(wordsOf(`${p.firstName} ${p.lastName}`))]);
  const nins: (string | undefined)[] = r.passengers.map((p) => p.nin);
  /** The passengers whose name is in this piece of text; a surname they share isn't enough. */
  const named = (piece: string): number[] => {
    const words = new Set(wordsOf(piece));
    const scores = names.map((n, i) => (n.some((w) => words.has(w) && !names.some((o, j) => j !== i && o.includes(w))) || (n.length > 0 && n.every((w) => words.has(w))) ? n.filter((w) => words.has(w)).length : 0));
    return scores.flatMap((s, i) => (s > 0 ? [i] : []));
  };
  const loose: string[] = [];
  marks.forEach((m, k) => {
    const since = k > 0 ? marks[k - 1]!.end : 0;
    const lineStart = text.lastIndexOf("\n", m.at - 1) + 1;
    const lineEnd = text.indexOf("\n", m.end) < 0 ? text.length : text.indexOf("\n", m.end);
    const until = Math.min(lineEnd, marks[k + 1]?.at ?? text.length);
    const numberFirst = !/\p{L}{2}/u.test(text.slice(lineStart, Math.min(m.at, marks.find((x) => x.at >= lineStart)!.at)));
    const before = numberFirst ? [] : named(text.slice(Math.max(since, lineStart), m.at));
    const after = named(text.slice(m.end, until));
    const above = named(text.slice(since, m.at));
    const whose = [before, after, above].find((w) => w.length === 1)?.[0] ?? (r.passengers.length === 1 ? 0 : -1);
    if (whose >= 0) nins[whose] = m.last6!;
    else loose.push(m.last6!);
  });
  const without = nins.flatMap((n, i) => (n ? [] : [i]));
  if (loose.length > 0 && loose.length === without.length) {
    // In order, but only where the names were written in the order they are asked in.
    const lower = text.toLowerCase();
    const place = without.map((i) => lower.indexOf(names[i]!.find((w) => !names.some((o, j) => j !== i && o.includes(w))) ?? "\u0000"));
    if (loose.length === 1 || place.every((p, i) => p >= 0 && (i === 0 || p > place[i - 1]!))) without.forEach((i, n) => (nins[i] = loose[n]));
  }
  return { ...r, passengers: r.passengers.map((p, i) => (nins[i] ? { ...p, nin: nins[i] } : p)) };
}
