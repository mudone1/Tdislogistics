import { AIRPORT_ALIASES } from "@/modules/travel-assistant/parser/aliases";
import { withoutAges } from "./childAge";

// Was everyone in the message read? (TDIS, 2026-12-25: a request for five was
// held for three, and nothing was said.) The names written in the message, and
// a count such as "5 pax", are compared with the passengers the reader found.
// When someone looks left out, or two people joined into one, the group is
// asked before anything is booked. A count sent afterwards ("3 pax") settles it.

interface Person {
  firstName: string;
  lastName: string;
}

const TITLE = "mr|mrs|ms|miss|master|mstr|dr|doctor";
const TITLED = new RegExp(`(?:^|[^\\p{L}])(?:${TITLE})(?![\\p{L}])[.*_:]*\\s+`, "giu");

/**
 * "MissJIDENNA NJOKU" as "Miss JIDENNA NJOKU" (TDIS, 2026-12-26: three passengers typed so
 * were asked about as three more). Only where the capital shows the join ("MrJohn", "MissADA").
 * All capitals stay: "MRSAMUEL" may be MR SAMUEL or MRS AMUEL, so the group is asked.
 */
export function splitStuckTitles(text: string): string {
  return text.replace(/(^|[^\p{L}])([Mm]rs|[Mm]r|[Mm]iss|[Mm]s|[Mm]aster|[Mm]str|[Dd]r)(?=\p{Lu}[\p{L}'-]*\p{L})/gu, "$1$2 ");
}

/** Words that are never part of a list of names. */
const NOT_NAMES = new Set(
  (
    "a an the and or plus with for from to on at in by of is are my your our their his her this that these it i we you he she they me us " +
    "please pls plz kindly book booking booked hold ticket tickets tkt flight flights fly flying travel travelling traveling trip fare fares price quote " +
    "return returning round one way oneway only next today tomorrow tmrw morning afternoon evening night noon time date day am pm hrs hours " +
    "name names passenger passengers pax person persons people adult adults child children infant infants baby kid kids dob born male female " +
    "economy premium business class cabin seat seats available confirm confirmed cheapest first last surname number phone email mail contact call gmail yahoo com " +
    "good hello hi dear boss sir ma madam thanks thank regards ok okay yes no not copy noted urgent asap total amount payment pay paid naira ngn " +
    "air airline airlines airways airpeace united usf valuejet jet xejet rano arik aero ibom ibomair overland nigeria future full same route airport terminal pnr"
  ).split(" ")
);
for (const name of Object.keys(AIRPORT_ALIASES)) for (const w of name.toLowerCase().split(/[^a-z]+/)) if (w.length > 1) NOT_NAMES.add(w);

/** A line that is only a date, its numbers aside. Sunday, May and June are names too, so they count only when nothing else is there. */
const DATE_ONLY =
  /^(?:[\s\d.,/()*_-]|(?:st|nd|rd|th|of|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thur?s?(?:day)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?![\p{L}]))+$/iu;

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}']+/u).filter((w) => w.length > 1); // a hyphen parts two words: names are kept without them

/** The same word, one slip of the pen allowed in a longer one. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}
const shared = (a: string[], b: string[]) => a.filter((w) => b.some((x) => sameWord(w, x))).length;

/** The name at the start of a piece of text, up to the first thing that isn't one. */
function leadingName(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[\p{L}'-]+|[^\p{L}\s'*_.-]/gu)) {
    const w = m[0];
    if (/^[^\p{L}]/u.test(w)) {
      if (w === "," && out.length === 1) continue; // "OKAFOR, John"
      break;
    }
    if (NOT_NAMES.has(w.toLowerCase())) break;
    if (w.length > 1) out.push(w);
  }
  return out;
}

/** The names on a line that is nothing but names ("3. Faith Omosogie", "John Okafor, Mary Obi"), else none. */
function plainNames(line: string): string[][] {
  // "27th Dec" lost its number below and "th Dec" was asked about as a passenger (TDIS, 2026-12-26).
  if (DATE_ONLY.test(line) || /^\s*\d+(?:st|nd|rd|th|kgs?)(?![\p{L}])/iu.test(line)) return [];
  const text = line
    .replace(/^\s*b\s+/i, "")
    .replace(/^[\s\d.):*•_-]+/, "")
    .replace(/^(?:names?|pax|passengers?)\s*[:-]\s*/i, "")
    .replace(/^(?:child|infant)\s*[:-]?\s+/i, "")
    .replace(/[\s([-]*(?:adult|child|infant|male|female|m|f)?[\s)\].*_-]*$/i, "")
    .replace(/[\s(,-]*(?:dob\s*[:.-]?\s*)?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}[\s)]*$/i, "");
  if (!text || /[\d@:?]/.test(text)) return [];
  const pieces = text.split(/\s*[,;&/+]\s*|\s+and\s+/i).filter(Boolean).map((p) => p.split(/\s+/).map((w) => w.replace(/[.*_]/g, "")).filter((w) => w.length > 1));
  const names = pieces.length > 1 && pieces.every((p) => p.length >= 2) ? pieces : [pieces.flat()];
  return names.every((n) => n.length >= 2 && n.length <= 5 && n.every((w) => /^[\p{L}'-]+$/u.test(w) && !NOT_NAMES.has(w.toLowerCase()))) ? names : [];
}

/** Every name written in the message: the titled ones, and the plain lines next to a passenger's. */
function writtenNames(text: string, people: string[][]): string[][] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const isPassenger = (n: string[]) => people.some((p) => shared(wordsOf(n.join(" ")), p) >= 2);
  const found = lines.map((line) => {
    const starts = [...line.matchAll(TITLED)];
    const titled = starts.map((m, i) => leadingName(line.slice(m.index! + m[0].length, starts[i + 1]?.index ?? line.length))).filter((n) => n.length >= 2);
    return starts.length > 0 ? { names: titled, sure: titled.length > 0 } : { names: plainNames(line), sure: false };
  });
  for (const f of found) if (f.names.some(isPassenger)) f.sure = true;
  // A plain line counts only inside the list of passengers.
  for (let i = 1; i < found.length; i++) if (found[i - 1]!.sure && found[i]!.names.length) found[i]!.sure = true;
  for (let i = found.length - 2; i >= 0; i--) if (found[i + 1]!.sure && found[i]!.names.length) found[i]!.sure = true;
  return found.flatMap((f) => (f.sure ? f.names : []));
}

/** The number of travellers the message gives, the last one written; null when it gives none. */
export function saidCount(text: string): number | null {
  const pax = [...text.matchAll(/(?:^|[^\d:.,/])(\d{1,2})\s*(?:pax|pass?engers?|persons?|people|travell?ers?)(?![\p{L}])/giu)].at(-1);
  if (pax) return Number(pax[1]);
  const kinds = ["adults?", "child(?:ren)?|kids?", "infants?|bab(?:y|ies)"].map((k) => [...text.matchAll(new RegExp(`(?:^|[^\\d:.,/])(\\d{1,2})\\s*(?:${k})(?![\\p{L}])`, "giu"))].at(-1));
  return kinds.some(Boolean) ? kinds.reduce((n, m) => n + (m ? Number(m[1]) : 0), 0) : null;
}

/** What to ask when the passengers read aren't everyone in the message; null when they are. */
export function passengerGap(written: string, passengers: Person[]): string | null {
  const text = splitStuckTitles(withoutAges(written));
  const people = passengers.map((p) => wordsOf(`${p.firstName} ${p.lastName}`)).filter((p) => p.length > 0);
  const count = passengers.length;
  if (count === 0) return null; // the names are asked for already
  const said = saidCount(text);
  if (said === count) return null;

  const used = new Set<number>();
  const taken: string[][] = [];
  const left: string[] = [];
  for (const name of writtenNames(text, people)) {
    const words = wordsOf(name.join(" "));
    let best = -1;
    let score = 1;
    people.forEach((p, i) => {
      const n = used.has(i) ? 0 : shared(words, p);
      if (n > score) [best, score] = [i, n];
    });
    // Written twice, or again with a title or one more name.
    const again = taken.some((t) => shared(words, t) === words.length || shared(t, words) === t.length);
    if (again) continue;
    taken.push(words);
    if (best >= 0) used.add(best);
    else left.push(name.join(" "));
  }
  if (left.length === 0 && (said === null || said < count)) return null;

  const read = `I read ${count} (${passengers.map((p) => `${p.firstName} ${p.lastName}`.trim()).join(", ")})`;
  if (left.length === 0) return `the other passengers: ${read}, but the message says ${said}. Send the missing names, or reply "${count} pax" if ${count} is correct`;
  return `check the passengers: ${read}, but the message also has ${left.join(", ")}. Send all the names again, one on each line, or reply "${count} pax" if ${count} is correct`;
}
