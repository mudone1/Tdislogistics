import { MONTH_WORD, plusDays } from "./travelDate";

// "Asaba to Abuja Friday", sent on Wednesday 30 December, was booked for
// Thursday 31 December (TDIS, 2026-12-30): the AI was told the date but not the
// day of the week, and nothing checked its answer. The AI is now given the
// coming days, and a weekday in the message decides the date, not the AI.

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const KEYS = NAMES.map((n) => n.slice(0, 3).toLowerCase());
const WEEKDAY = "(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
const TITLE = "(?:mr|mrs|ms|miss|master|mstr|dr|doctor|chief|alhaji|alhaja|pastor)";
const RETURN = /\b(?:return(?:ing)?|(?:com(?:e|ing)|going|fly(?:ing)?)\s+back|back)\b/i;
/** Another way the day is said, which the weekday must not replace. */
const OTHER_DAY = new RegExp(
  [
    "\\b(?:today|tonight|tomm?orr?ow|tomoro|tmrw?|tmw|2moro|2mrw)\\b",
    "\\b\\d{1,2}\\s*(?:st|nd|rd|th)\\b",
    `\\b\\d{1,2}[\\s,.-]*(?:of\\s+)?${MONTH_WORD}`,
    `\\b${MONTH_WORD}[\\s,.-]*\\d{1,2}\\b`,
    "\\b20\\d{2}-\\d{1,2}-\\d{1,2}\\b",
    "(?<![\\d/-])\\d{1,2}[/-]\\d{1,2}(?![\\d/-])",
    "\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b",
    // "Friday 15", not "Friday 7am", "Friday 7:30" or "Friday 2 pax"
    `\\b${WEEKDAY}[\\s,]+\\d{1,2}(?![\\d:.]|\\s*(?:am|pm|a\\.m|p\\.m|hrs?|o'?clock|pax|adults?|persons?|people|passengers?|seats?)\\b)`,
  ].join("|"),
  "i"
);
/** "next Friday", "Friday next week": either Friday may be meant, so only the day of the week is checked. */
const LATER = /\b(?:next|upper|following|after)\b/i;

const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Wednesday 2026-12-30. The coming days: Thursday 2026-12-31, ..." for the AI. */
export function todayForAi(today: string): string {
  const day = (iso: string) => `${NAMES[dayOf(iso)]} ${iso}`;
  return `${day(today)}. The coming days: ${[1, 2, 3, 4, 5, 6, 7].map((n) => day(plusDays(today, n))).join(", ")}`;
}

/** The text without the passengers' names (Friday, Sunday and Monday are names too) and dates of birth. */
export function withoutPeople(text: string, names: string[]): string {
  let out = text;
  for (const name of names) {
    const words = name.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);
    if (words.length > 1 && words.some((w) => new RegExp(`^${WEEKDAY}$`, "i").test(w))) out = out.replace(new RegExp(`(?<!\\p{L})${words.map(escape).join("[^\\p{L}\\p{N}]+")}(?!\\p{L})`, "giu"), " ; ");
  }
  return out
    .replace(new RegExp(`\\b${TITLE}\\b[. ]*${WEEKDAY}\\b`, "gi"), " ; ")
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-](?:19\d{2}|20[01]\d|202[0-5])\b/g, " ")
    .replace(new RegExp(`\\b\\d{1,2}[\\s,.-]*(?:st|nd|rd|th)?[\\s,.-]*(?:of\\s+)?${MONTH_WORD}[\\s,.-]*(?:19\\d{2}|20[01]\\d|202[0-5])\\b`, "gi"), " ");
}

/** The dates the weekdays in this part of the message allow; null when it names none, or says the day another way. */
function wanted(part: string): { days: number[]; later: boolean } | null {
  if (OTHER_DAY.test(part)) return null;
  const days = [...part.matchAll(new RegExp(`(?<![\\p{L}@.])${WEEKDAY}(?![\\p{L}@])`, "giu"))].map((m) => KEYS.indexOf(m[0].slice(0, 3).toLowerCase()));
  return days.length ? { days, later: LATER.test(part) } : null;
}

function fix(date: string | null, want: { days: number[]; later: boolean } | null, from: string, pick: "first" | "last"): string | null {
  if (!want) return date;
  // Friday said on a Friday may be today or a week from now: the reader's choice stands.
  if (date && want.days.includes(dayOf(date)) && date >= from && (want.later || date <= plusDays(from, 7))) return date;
  // "next Friday" read as some other day: asked about, not guessed.
  if (want.later) return null;
  const day = pick === "first" ? want.days[0]! : want.days[want.days.length - 1]!;
  return plusDays(from, (day - dayOf(from) + 7) % 7);
}

/**
 * The dates read from a message, put right by the weekdays written in it. A
 * date written in numbers, "today" and "tomorrow" are left as they were read.
 */
export function weekdayDates(read: { date: string | null; returnDate: string | null }, text: string, names: string[], today: string): { date: string | null; returnDate: string | null } {
  const said = withoutPeople(text, names);
  const back = read.returnDate ? RETURN.exec(said) : null;
  let out = back ? said.slice(0, back.index) : said;
  let home = back ? said.slice(back.index) : "";
  if (read.returnDate && !back) {
    // The way back on its own line, without "return": the last weekday is its.
    const all = [...said.matchAll(new RegExp(`(?<!\\p{L})${WEEKDAY}(?!\\p{L})`, "giu"))];
    if (all.length > 1) {
      const cut = said.lastIndexOf("\n", all[all.length - 1]!.index);
      const at = cut > all[0]!.index ? cut : all[all.length - 1]!.index;
      out = said.slice(0, at);
      home = said.slice(at);
    }
  }
  const date = fix(read.date, wanted(out), today, "first");
  const returnDate = read.returnDate ? fix(read.returnDate, wanted(home), date ?? today, "last") : null;
  if (date !== read.date || returnDate !== read.returnDate) console.warn(`[dates] weekday in the message: ${read.date}/${read.returnDate} read, ${date}/${returnDate} used`);
  return { date, returnDate };
}
