// "child", "infant" or an age written beside a passenger's name (TDIS,
// 2026-12-27): "Miss Barakat Aliyu 10years", "Infant Master David Obi",
// "Miss Ada Obi (1 year 2 months)". The airlines want a date of birth, so one
// that fits is worked out. A date of birth written in the message always wins.

export interface AgeMark {
  kind: "CHILD" | "INFANT" | null;
  /** The age written, in months ("1 year 2 months" is 14); null when none. */
  months: number | null;
}

const KIND = "child(?:ren)?|chd|chld|kids?|infants?|inf|bab(?:y|ies)|new\\s?-?born";
// The usual slips too: "8yeas", "8 yers", "8ys" (TDIS, 2026-12-29).
const YEARS = "(?:years?|yrs?|yeas|yeras?|yaers?|yers?|yesrs?|yeards?|ys|y\\s?\\/?\\s?o|y)\\.?";
const MONTHS = "(?:months?|mnths?|mths?|mos?)\\.?";
const AGE = `(?:aged?\\s*[:-]?\\s*)?\\d{1,2}\\s*(?:${YEARS}(?![a-z])(?:\\s*(?:and|&|,)?\\s*\\d{1,2}\\s*${MONTHS}(?![a-z]))?|${MONTHS}(?![a-z]))(?:\\s*-?\\s*old(?![a-z]))?|aged?\\s*[:-]?\\s*\\d{1,2}(?![\\d/.-])`;
const MARK = `(?:${AGE}|(?:${KIND})(?![a-z]))`;
const TITLE = "(?:mr|mrs|ms|miss|master|mstr|dr|doctor)(?![a-z])[.*_:]*";

const AFTER = new RegExp(`^((?:[\\s*_.]*${TITLE})?[\\s,;(\\[{:*_./|=~–—-]*)(${MARK}(?:[\\s,;()\\[:*_–-]*${MARK})*)`, "i");
const BEFORE = new RegExp(`(?:^|[^a-z0-9])(${MARK}(?:[\\s,;()\\[:*_–-]*${MARK})*)([\\s)\\]:*_.–-]*(?:${TITLE}\\s*)?[*_\\s]*)$`, "i");
const BARE_LINE = new RegExp(`^[\\s(*_•.-]*(?:\\d{1,2}[.)]?\\s+)?(${MARK}(?:[\\s,;()\\[:*_–-]*${MARK})*)[\\s):*_.-]*$`, "i");

function readMark(said: string): AgeMark {
  const kinds = [...said.matchAll(new RegExp(`(?:^|[^a-z])(${KIND})(?![a-z])`, "gi"))].map((m) => (/^(?:inf|bab|new)/i.test(m[1]!) ? ("INFANT" as const) : ("CHILD" as const)));
  const years = new RegExp(`(\\d{1,2})\\s*${YEARS}(?![a-z])`, "i").exec(said) ?? /aged?\s*[:-]?\s*(\d{1,2})(?!\d|\s*(?:mo|mn|mt))/i.exec(said);
  const months = new RegExp(`(\\d{1,2})\\s*${MONTHS}(?![a-z])`, "i").exec(said);
  return {
    kind: kinds[0] ?? null,
    months: years || months ? Number(years?.[1] ?? 0) * 12 + Number(months?.[1] ?? 0) : null,
  };
}

/** The message without the ages, so "10 years" is never taken for a day or a time. */
export const withoutAges = (text: string): string => text.replace(new RegExp(`(^|[^a-z0-9/.:-])(?:${AGE})`, "gi"), "$1 ");

/** A name without an age, or "child" or "infant" at either end, where a first and last name are left. */
export function nameWithoutKind(name: string): string {
  const bare = withoutAges(name).replace(/[\s(,)-]+$/, "").replace(new RegExp(`^(?:${KIND})[\\s:.-]+`, "i"), "").replace(new RegExp(`[\\s(,-]+(?:${KIND})\\)?$`, "i"), "").trim();
  if (bare.split(/\s+/).length >= 2) return bare;
  return withoutAges(name).replace(/[\s(,)-]+$/, "").trim() || name; // "Precious 8yrs" is Precious
}

/** Where a name stands in the message: as written, else a line with all its words. */
function findName(text: string, name: string, used: [number, number][]): [number, number] | null {
  const words = name.split(/[^\p{L}'-]+/u).filter(Boolean); // letters, ' and - only: nothing to escape ("\\-" crashes a "u" pattern)
  if (!words.length) return null;
  const free = (a: number, b: number) => used.every(([x, y]) => b <= x || a >= y);
  for (const m of text.matchAll(new RegExp(`(^|[^\\p{L}])(${words.join("[^\\p{L}\\d\\n]+")})(?![\\p{L}])`, "giu"))) {
    const at = m.index! + m[1]!.length;
    if (free(at, at + m[2]!.length)) return [at, at + m[2]!.length];
  }
  let start = 0;
  for (const line of text.split("\n")) {
    const spots = words.map((w) => new RegExp(`(^|[^\\p{L}])(${w})(?![\\p{L}])`, "iu").exec(line));
    if (spots.every(Boolean)) {
      const from = start + Math.min(...spots.map((s) => s!.index + s![1]!.length));
      const to = start + Math.max(...spots.map((s) => s!.index + s![0].length));
      if (free(from, to)) return [from, to];
    }
    start += line.length + 1;
  }
  return null;
}

/** The first word of a name nobody else has: "Precious", where only the parent's line has the surname. */
function findOwnWord(text: string, i: number, people: { name: string }[], used: [number, number][]): [number, number] | null {
  const wordsOf = (name: string) => name.split(/[^\p{L}'-]+/u).filter((w) => w.length > 2);
  const others = new Set(people.flatMap((p, k) => (k === i ? [] : wordsOf(p.name).map((w) => w.toLowerCase()))));
  for (const w of wordsOf(people[i]!.name)) {
    if (others.has(w.toLowerCase())) continue;
    for (const m of text.matchAll(new RegExp(`(^|[^\\p{L}\\d@._-])(${w})(?![\\p{L}@_])`, "giu"))) {
      const at = m.index! + m[1]!.length;
      if (used.every(([x, y]) => at + w.length <= x || at >= y)) return [at, at + w.length];
    }
  }
  return null;
}

/** What is written beside each name, in the order given; null for a name with nothing. */
export function ageMarks(text: string, people: { name: string; title: string | null }[]): (AgeMark | null)[] {
  const spans: ([number, number] | null)[] = [];
  for (const p of people) spans.push(findName(text, p.name, spans.filter((s): s is [number, number] => !!s)));
  spans.forEach((s, i) => {
    if (!s) spans[i] = findOwnWord(text, i, people, spans.filter((x): x is [number, number] => !!x));
  });
  const said: string[][] = people.map(() => []);
  // A married woman or a doctor is never the child: the word belongs to the other name.
  const grown = (i: number) => /^(?:mrs|dr)$/i.test(people[i]!.title ?? "");
  const order = spans.map((s, i) => ({ s, i })).filter((x): x is { s: [number, number]; i: number } => !!x.s).sort((a, b) => a.s[0] - b.s[0]);

  order.forEach(({ s, i }, k) => {
    const next = order[k + 1];
    const eol = text.indexOf("\n", s[1]) < 0 ? text.length : text.indexOf("\n", s[1]);
    const after = AFTER.exec(text.slice(s[1], Math.min(eol, next?.s[0] ?? eol)));
    if (after) {
      // "A Obi, child Master B Obi": beside B, with a comma between it and A.
      const rest = text.slice(s[1] + after[0].length, next?.s[0] ?? s[1]);
      const sameLine = !!next && next.s[0] <= eol;
      const nearerNext = sameLine && !/[,;/|&+]|\band\b/i.test(rest) && (/[,;/|]/.test(after[1]!) || grown(i));
      if (!nearerNext) said[i]!.push(after[2]!);
    } else if (!grown(i)) {
      // "Miss Ada Obi (8)", "Master Sani Obi 6": a number alone, ending the line.
      const bare = /^[\s,;(\[{:*_./|=~–—-]+(\d{1,2})[\s)\]}*_.,-]*$/.exec(text.slice(s[1], Math.min(eol, next?.s[0] ?? eol)));
      const young = /^(?:miss|master|mstr)$/i.test(people[i]!.title ?? "") || /[([{]\s*\d/.test(bare?.[0] ?? "");
      if (bare && young && Number(bare[1]) >= 1 && Number(bare[1]) <= 11) said[i]!.push(`${bare[1]} years`);
    }
    const prev = order[k - 1];
    const bol = text.lastIndexOf("\n", s[0] - 1) + 1;
    const from = Math.max(bol, prev?.s[1] ?? 0);
    const before = BEFORE.exec(text.slice(from, s[0]));
    if (before) {
      const lead = text.slice(from, s[0] - before[0].length + (before[0].length - before[1]!.length - before[2]!.length));
      if (from === bol || /[,;/|&+]|\band\b/i.test(lead) || (prev && grown(prev.i))) said[i]!.push(before[1]!);
    }
  });

  // A word or age on a line of its own: a heading over the names below it, or
  // it follows the name above. An age is always the name above's.
  let at = 0;
  const lines = text.split("\n").map((line) => {
    const start = at;
    at += line.length + 1;
    return { mark: BARE_LINE.exec(line)?.[1] ?? null, adults: /^\W*(?:\d+\s*)?adults?\W*$/i.test(line), blank: !line.trim(), people: order.filter(({ s }) => s[0] >= start && s[0] < at).map(({ i }) => i) };
  });
  const isKindLine = (l: (typeof lines)[number]) => !!l.mark && readMark(l.mark).months === null;
  const lastKind = lines.map(isKindLine).lastIndexOf(true);
  const headings = lastKind >= 0 && lines.slice(lastKind + 1).some((l) => l.people.length > 0);
  let heading: string | null = null;
  let above: number[] = [];
  for (const l of lines) {
    if (l.people.length) {
      if (heading) for (const i of l.people) if (!grown(i)) said[i]!.push(heading);
      above = l.people;
    } else if (l.mark && isKindLine(l) && headings) heading = l.mark;
    else if (l.mark && above.length === 1 && [...l.mark.matchAll(new RegExp(`\\d\\s*${YEARS}(?![a-z])`, "gi"))].length < 2) said[above[0]!]!.push(l.mark);
    else if (!l.blank && !l.mark) heading = null;
    if (l.adults) heading = null;
  }

  const marks = said.map((s, i) => {
    if (!s.length) return null;
    const m = readMark(s.join(" "));
    return grown(i) && m.months === null ? null : m;
  });
  // The names sent again, now with the ages: the later list is read for whoever has none yet.
  const end = Math.max(0, ...spans.map((s) => s?.[1] ?? 0));
  const left = people.map((_, i) => i).filter((i) => !marks[i]);
  if (!end || !left.length || !left.some((i) => findName(text.slice(end), people[i]!.name, []))) return marks;
  const later = ageMarks(text.slice(end), people);
  return marks.map((m, i) => m ?? later[i]!);
}

/**
 * Ages of children written in the message that no passenger got (TDIS,
 * 2026-12-29: 8, 6 and 6 years, and all four were held as adults): asked about
 * before anything is booked. null when every one has its child or infant.
 */
export function ageGap(text: string, passengers: { firstName: string; lastName: string; type?: string }[]): string | null {
  if (!passengers.length || /\ball\s+(?:are\s+)?adults?\b/i.test(text)) return null;
  const ages = [...text.matchAll(new RegExp(`(?:^|[^a-z0-9/.:-])(${AGE})`, "gi"))].map((m) => m[1]!.trim()).filter((a) => (readMark(a).months ?? 999) < 144);
  const young = passengers.filter((p) => p.type === "CHILD" || p.type === "INFANT").length;
  // Names sent again with their ages: each age is in the message twice.
  const again = passengers.some((p) => /\p{L}/u.test(p.firstName[0] ?? "") && [...text.matchAll(new RegExp(`(?<![\\p{L}\\d@._-])${p.firstName.split(/[^\p{L}]+/u)[0]}(?![\\p{L}\\d@._])`, "giu"))].length > 1);
  if ((again ? Math.ceil(ages.length / 2) : ages.length) <= young) return null;
  return `whose ages these are (${ages.join(", ")}): I read ${passengers.length} passengers (${passengers.map((p) => `${p.firstName} ${p.lastName}`.trim()).join(", ")}) and ${young ? `only ${young} as a child or infant` : "all as adults"}. Send all the names again, one on each line with the age after the name, or reply "all adults"`;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** `months` and `days` before a day; the 31st becomes the month's last day. */
function dayBefore(day: string, months: number, days: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 - months, Math.min(d, last) - days)));
}

/**
 * A date of birth that fits. An age: just turned it, so it still holds on a
 * later travel date. Only "child" or "infant": 5 to 8 years, or 1 to 6 months,
 * before today, so the passenger is still one at the end of any trip we book
 * (12 months ahead at most). The same name always gets the same day, since one
 * request can be read more than once (multi-city, cabins).
 */
export function birthDateFor(mark: AgeMark, name: string, today: string): string {
  if (mark.months !== null) return dayBefore(today, mark.months, 1);
  let n = 7;
  for (const c of name.toLowerCase().split(/\s+/).sort().join(" ")) n = (n * 31 + c.codePointAt(0)!) % 1_000_003;
  return mark.kind === "INFANT" ? dayBefore(today, 1, n % 150) : dayBefore(today, 60, n % 1095);
}
