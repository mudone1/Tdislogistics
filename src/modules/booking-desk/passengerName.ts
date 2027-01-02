// TDIS rules for splitting a passenger's full name into the first-name and
// last-name boxes (agreed with the user 2026-12-14). Done in code, not by the
// AI, so no name is ever dropped: every word the customer wrote lands in one
// of the two boxes. Applied in this order:
//   1. The name or names written in CAPITALS (among normal-case names) are the
//      surname, on every airline and wherever they stand; everything else is
//      the first name. Nothing later may change it (TDIS, 2026-12-30).
//      "Surname, First" without capitals works the same.
//   2. A woman (Mrs / Miss / Ms, or a name known as female): her female
//      name(s) go in the first name, the other (male) name(s) in the last name.
//   3. Otherwise by position:
//      United / XeJet / Rano / Enugu Air: the last name is the last word
//        (the last two when there are 4 or more names), the rest first name.
//        "Esther Ogechi Ifejikalu" -> first "Esther Ogechi", last "Ifejikalu".
//      ValueJet: the other way round — the first word is the surname (the
//        first two when there are 4 or more names), the rest first name.
// Honorifics (Chief, Alhaji, Professor, Honourable, ...) always stay at the
// front of the first name.

import type { StaffLoginAirline } from "@/modules/staff/airlineLogins";

const HONORIFICS = new Set(
  [
    "honourable", "honorable", "hon", "professor", "prof", "chief", "alhaji", "alhaja", "alh", "hajiya", "hajia", "engr",
    "engineer", "barr", "barrister", "pastor", "rev", "reverend", "evangelist", "bishop", "apostle", "prophet", "senator",
    "sen", "mallam", "malam", "sir", "lady", "dame", "otunba", "oba", "arc", "architect", "pharm", "capt",
    "captain", "col", "gen", "major", "lt", "justice", "imam", "sheikh", "deacon", "deaconess", "elder", "comrade", "comr",
  ].map((w) => w.toLowerCase())
);

// Titles that are also people's names. In capitals, with no other name in
// capitals, one of these is the surname: "JUSTICE Peter Musa". Igwe is not in
// the list above at all: it is nearly always a surname, and "IGWE Peter Musa"
// was ticketed with the surname Musa (TDIS, 2027-01-02).
const TITLE_OR_NAME = new Set(["oba", "justice", "major"]);

/** A word the AI may take for a title although it can be the passenger's own name. */
export const mayBeName = (w: string): boolean => w.toLowerCase() === "igwe" || TITLE_OR_NAME.has(w.toLowerCase());

/**
 * Private chat: the AI gives the title apart from the name, so "IGWE Peter
 * Musa" comes as title "IGWE", name "Peter Musa". The whole name when that
 * title is really part of it, null when it is a title. Igwe is always a name;
 * the others only in capitals with no other name in capitals.
 */
export function nameWithItsTitle(title: string | null | undefined, fullName: string | null | undefined, message: string): string | null {
  const t = (title ?? "").trim();
  const name = (fullName ?? "").trim();
  if (!name || !mayBeName(t)) return null;
  const has = name.toLowerCase().split(/[^a-z]+/).includes(t.toLowerCase());
  const whole = caseAsWritten(has ? name : `${t} ${name}`, message);
  if (t.toLowerCase() === "igwe") return whole;
  const caps = words(whole).filter(isCaps);
  return caps.length === 1 && caps[0]!.toLowerCase() === t.toLowerCase() ? whole : null;
}

const FEMALE_TITLES = /^(mrs|miss|ms)\.?$/i;

export interface NameSplitInput {
  /** Every name word as the customer wrote it (title left out). */
  fullName: string;
  airline: StaffLoginAirline | null;
  title: string | null;
  gender: unknown;
  /** Words of the name the AI knows as female given names. */
  femaleNames?: readonly string[];
}

/**
 * A name without its hyphens, a space in their place: "Divine-gift" is booked
 * as "Divine gift" (TDIS, 2026-12-31). Done after the surname is chosen, so
 * "Bello-Musa" stays one surname, "Bello Musa".
 */
export const withoutHyphens = (name: string): string => name.replace(/[-\u2010-\u2015\u2212]+/g, " ").replace(/\s+/g, " ").trim();

export const isCaps = (w: string): boolean => w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase();

/** The surname was chosen by its capitals: every word of it has them, and no given name does. */
export function surnameInCapitals(p: { firstName: string; lastName: string }): boolean {
  const { rest } = takeHonorifics(words(p.firstName));
  const last = words(p.lastName);
  return last.length > 0 && last.every(isCaps) && rest.length > 0 && !rest.some(isCaps);
}

export function splitPassengerName(input: NameSplitInput): { firstName: string; lastName: string } {
  const raw = input.fullName.replace(/[^A-Za-zÀ-ɏ' ,-]/g, " ").replace(/\s+/g, " ").trim();

  const all = dedupe(words(raw.replace(/,/g, " ")));
  const { honorifics, rest: names } = takeHonorifics(all);
  const join = (first: string[], last: string[]) => ({ firstName: [...honorifics, ...first].join(" "), lastName: last.join(" ") });

  // 1. Capitals mark the surname (only when not every name is in capitals).
  const caps = names.filter(isCaps);
  if (caps.length > 0 && caps.length < names.length) return join(names.filter((w) => !isCaps(w)), caps);

  const capsTitle = honorifics.filter((w) => isCaps(w) && TITLE_OR_NAME.has(w.toLowerCase()));
  if (capsTitle.length > 0 && caps.length === 0 && names.length > 0)
    return { firstName: [...honorifics.filter((w) => !capsTitle.includes(w)), ...names].join(" "), lastName: capsTitle.join(" ") };

  // "Surname, First Middle": the part before the comma is the surname.
  const comma = raw.indexOf(",");
  if (comma > 0) {
    const before = words(raw.slice(0, comma));
    const after = words(raw.slice(comma + 1));
    if (before.length && after.length) {
      const { honorifics, rest } = takeHonorifics(after);
      return { firstName: [...honorifics, ...rest].join(" "), lastName: before.join(" ") };
    }
  }

  if (names.length === 0) return join([], []);
  if (names.length === 1) return join(names, []); // a surname is still needed: the customer is asked

  // 2. A woman: her female name(s) first, the male name(s) last.
  const woman = FEMALE_TITLES.test(input.title ?? "") || input.gender === "female";
  if (woman && input.femaleNames?.length) {
    const female = new Set(input.femaleNames.map((w) => w.toLowerCase()));
    const hers = names.filter((w) => female.has(w.toLowerCase()));
    if (hers.length > 0 && hers.length < names.length) return join(hers, names.filter((w) => !female.has(w.toLowerCase())));
  }

  // 3. By position.
  const surnameWords = names.length >= 4 ? 2 : 1;
  if (input.airline === "VALUEJET") return join(names.slice(surnameWords), names.slice(0, surnameWords));
  return join(names.slice(0, names.length - surnameWords), names.slice(names.length - surnameWords));
}

function words(s: string): string[] {
  return s
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => /[A-Za-zÀ-ɏ]/.test(w));
}

/** The same name written twice ("Theresa AFE Theresa") is kept once, the one in capitals when only one is. */
function dedupe(ws: string[]): string[] {
  const seen = new Set<string>();
  const inCaps = new Set(ws.filter(isCaps).map((w) => w.toLowerCase()));
  ws = ws.filter((w) => isCaps(w) || !inCaps.has(w.toLowerCase()));
  return ws.filter((w) => {
    const k = w.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function takeHonorifics(ws: string[]): { honorifics: string[]; rest: string[] } {
  const honorifics: string[] = [];
  const rest: string[] = [];
  for (const w of ws) (HONORIFICS.has(w.toLowerCase().replace(/\.$/, "")) && rest.length === 0 ? honorifics : rest).push(w);
  return { honorifics, rest };
}

/**
 * The AI may change how a name is capitalised; capitals decide the surname,
 * so each word takes the case it has in the customer's own message.
 */
export function caseAsWritten(fullName: string, message: string): string {
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const ws = fullName.match(/[A-Za-zÀ-ɏ'-]+/g) ?? [];
  if (ws.length === 0) return fullName;
  // The whole name where it was written (so "Miss Amina Bello" isn't given
  // the capitals of "Mrs Aisha BELLO" on the line above).
  const whole = new RegExp(`(?<![A-Za-z])${ws.map(esc).join("[^A-Za-z]+")}(?![A-Za-z])`, "i").exec(message);
  if (whole) {
    const cased = whole[0].match(/[A-Za-zÀ-ɏ'-]+/g) ?? [];
    if (cased.length === ws.length) {
      let i = 0;
      return fullName.replace(/[A-Za-zÀ-ɏ'-]+/g, () => cased[i++]);
    }
  }
  // In another order: from the line that has every word of it.
  const has = (line: string) => ws.every((w) => new RegExp(`(?<![A-Za-z])${esc(w)}(?![A-Za-z])`, "i").test(line));
  const line = message.split(/\r?\n/).find(has);
  if (line !== undefined && line !== message) return caseAsWritten(fullName, line);
  return fullName.replace(/[A-Za-zÀ-ɏ'-]+/g, (w) => {
    if (new RegExp(`(?<![A-Za-z])${esc(w)}(?![A-Za-z])`).test(message)) return w; // written exactly so somewhere
    const m = new RegExp(`(?<![A-Za-z])${esc(w)}(?![A-Za-z])`, "i").exec(message);
    return m ? m[0] : w;
  });
}
