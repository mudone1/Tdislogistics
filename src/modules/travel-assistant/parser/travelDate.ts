/**
 * How a travel date is meant (TDIS, 2026-12-26). A ticket is valid 12 months,
 * so the year is never needed:
 *   "26th"   the coming 26th: this month, or next month once it has passed
 *   "3 Feb"  the coming 3 February
 *   "21 Dec" on 26 December: just passed, most likely a mistake, so it is asked about
 * A year that is written is kept as it is.
 */

/** Month names and short forms; not names that start like one (Mary, Janet, Julius). */
export const MONTH_WORD = "(?:jan(?:u[a-z]*)?|feb[a-z]*|mar(?:ch)?|apr(?:i[a-z]*)?|may|june?|july?|aug(?:ust)?|sep(?:t[a-z]*)?|oct(?:o[a-z]*)?|nov(?:e[a-z]*)?|dec(?:e[a-z]*)?)(?![a-z])";
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const monthOf = (word: string) => MONTH_KEYS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** A passed date is asked about when its next one is further off than this. */
const FAR_DAYS = 330;

const two = (n: number) => String(n).padStart(2, "0");
/** Null when there is no such day (31 February). */
export function isoOf(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? `${year}-${two(month)}-${two(day)}` : null;
}
export const plusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** "26th": the first one on or after `from`, this month or a later one that has that day. */
export function comingDay(day: number, from: string): string | null {
  const [y, m] = from.split("-").map(Number) as [number, number];
  for (let i = 0; i < 4; i++) {
    const iso = isoOf(y + Math.floor((m - 1 + i) / 12), ((m - 1 + i) % 12) + 1, day);
    if (iso && iso >= from) return iso;
  }
  return null;
}

/** A day and month: the first one on or after `from`. */
export function comingDayMonth(day: number, month: number, from: string): string | null {
  const y = Number(from.slice(0, 4));
  for (let i = 0; i < 5; i++) {
    const iso = isoOf(y + i, month, day);
    if (iso && iso >= from) return iso;
  }
  return null;
}

/**
 * The date read from a message (by the AI or the plain parser), put right by
 * the rules above. from: the return is counted from the outbound date.
 */
export function travelDate(date: string | null, text: string, today: string, from = today): string | null {
  if (!date) return null;
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const short = String(year).slice(2);
  if (new RegExp(`(?:^|\\D)${year}(?!\\d)`).test(text) || new RegExp(`\\b\\d{1,2}[/.-]\\d{1,2}[/.-]${short}(?!\\d)|\\b${MONTH_WORD}[\\s,'-]*${short}(?!\\d|\\s*(?:am|pm|st|nd|rd|th)\\b)`, "i").test(text) && !new RegExp(`\\b${MONTH_WORD}\\s*${day}\\b`, "i").test(text)) return date;
  const monthWritten = new RegExp(`(?:^|[^a-z])${MONTH_WORD}`, "i").test(text) || /\b\d{1,2}[/-]\d{1,2}\b/.test(text);
  if (!monthWritten && new RegExp(`\\b0?${day}\\s*(?:st|nd|rd|th)\\b`, "i").test(text)) return comingDay(day, from) ?? date;
  const next = comingDayMonth(day, month, from);
  if (!next) return date;
  if (next <= plusDays(today, FAR_DAYS)) return next;
  // Just passed: that passed day, for the question.
  return isoOf(Number(next.slice(0, 4)) - 1, month, day) ?? date;
}

/** Longer than a ticket is valid for. */
export const tooFarAhead = (date: string, today: string) => date > plusDays(today, 366);
