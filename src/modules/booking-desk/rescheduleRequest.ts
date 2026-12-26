import { sameAirport } from "../travel-assistant/core/airportCodes";
import { lagosDateString } from "../travel-assistant/deposits/lagosDate";
import { parseFlightQuery } from "../travel-assistant/parser/parseFlightQuery";
import { tooFarAhead, travelDate } from "../travel-assistant/parser/travelDate";

// "R ..." — a staff member replies R to a customer's ticket with the new
// route (optional) and date, and maybe a time: "R ABV-LOS 20th Dec 2pm",
// "R 20 Dec", "R return 22nd Dec 7am". Read without the AI.

export interface RescheduleRequest {
  origin: string | null; // null: keep the ticket's route
  destination: string | null;
  date: string; // YYYY-MM-DD
  time: string | null; // "HH:MM", when a time was written
  sameTime: boolean; // "same time": the ticket's own departure time
  leg: "outbound" | "return" | null; // which flight of a return ticket, when written
}

export function isRescheduleTrigger(text: string): boolean {
  return /^\s*R\s+\S/i.test(text) && !/^\s*R\s*(?:ok|okay)\b/i.test(text);
}

export function stripRescheduleTrigger(text: string): string {
  return text.replace(/^\s*R\s+/i, "");
}

const HALF = "(a\\.?\\s?m|p\\.?\\s?m)\\b\\.?";
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE = `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:\\s+20\\d{2})?|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?|\\b(?:today|tomorrow|tmrw?)`;
const GAP = "[\\s,]+(?:(?:at|by)\\s+)?";
const END = "(?=[\\s,.]*(?:return|returning|outbound|going)?[\\s,.]*$)";
const WITH_MINUTES = [
  new RegExp(`\\b(\\d{1,2})[:.](\\d{2})\\s*(?:${HALF})?(?!\\d)`, "i"), // 14:05, 7.30am
  // 730am, 7 30 a.m., but not the day in "Dec 12 10am" or the month in "22/12 10am"
  new RegExp(`\\b(\\d{1,2})(\\d{2})\\s*${HALF}|(?<!${MONTH}\\s+|\\d[/.-])\\b(\\d{1,2})\\s(\\d{2})\\s*${HALF}`, "i"),
  /\b(\d{1,2})(\d{2})\s*(?:hrs?|hours?)\b/i, // 0730hrs
  new RegExp(`(?<=(?:${DATE}|\\b[a-z]+day)${GAP})(\\d{1,2})\\s?(\\d{2})\\s*(?:${HALF})?${END}`, "i"), // "20 Dec 730", "tomorrow 7 30"
];
const HOUR_ONLY = [
  new RegExp(`\\b(\\d{1,2})\\s*${HALF}`, "i"), // 7am, 7 a.m.
  new RegExp(`(?<=(?:${DATE})${GAP})(\\d{1,2})${END}`, "i"), // "20 Dec 7"
];
const YEAR = /^20[2-3]\d$/;

/** A time written as 14:05, 2.30pm, 730am, 0730hrs, 2pm, 7 a.m., or last after the date ("20 Dec 730"), and the words it was in. */
export function writtenTime(text: string): { time: string; words: string; at: number } | null {
  const first = (all: RegExp[]) => all.map((re) => re.exec(text)).find((m) => m && !YEAR.test(m[0].trim())) ?? null;
  const withMinutes = first(WITH_MINUTES);
  const hourOnly = withMinutes ? null : first(HOUR_ONLY);
  const m = withMinutes ?? hourOnly;
  if (!m) return null;
  let hour = Number(m[1] ?? m[4]);
  const minute = withMinutes ? Number(withMinutes[2] ?? withMinutes[5]) : 0;
  const suffix = ((withMinutes ? withMinutes[3] ?? withMinutes[6] : hourOnly![2]) ?? "").toLowerCase().replace(/[.\s]/g, "");
  if (suffix === "pm" && hour < 12) hour += 12;
  if (suffix === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return { time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, words: m[0], at: m.index };
}

/** Reads the text after "R". Throws with a message for the control room when there's no date. */
export function parseRescheduleText(raw: string, earlier?: RescheduleRequest | null): RescheduleRequest {
  const text = stripRescheduleTrigger(raw).trim();
  const written = writtenTime(text);
  const time = written?.time ?? null;
  // The time is taken out first so "2.30pm" isn't read as part of the date.
  // The leg words too, so "return 22 Dec" isn't read as a round trip.
  const dateText = (written ? text.slice(0, written.at) + " " + text.slice(written.at + written.words.length) : text).replace(/\b(return|returning|back|coming back|outbound|going|departure|(?:1st|2nd|first|second) leg)\b/gi, " ");
  const plain = parseFlightQuery(dateText);
  const today = lagosDateString();
  plain.date = travelDate(plain.date, dateText, today);
  if (plain.date && plain.date < today) throw new Error(`The date in "${text}" has passed. Send the new date, like "R 20 Dec".`);
  if (plain.date && tooFarAhead(plain.date, today)) throw new Error(`The date in "${text}" is more than 12 months ahead. Send the new date, like "R 20 Dec".`);
  // A correction replying to an earlier "R ..." (TDIS, 2026-12-15): what it
  // gives replaces the earlier ask, the rest is kept.
  if (earlier) {
    const leg0 = /\b(return|returning|back|coming back|2nd leg|second leg)\b/i.test(text)
      ? "return"
      : /\b(outbound|going|departure|1st leg|first leg)\b/i.test(text)
        ? "outbound"
        : null;
    const route = plain.origin && plain.destination;
    const sameTime = !time && /\bsame\s+time\b/i.test(text);
    return {
      sameTime: sameTime || (!time && !!earlier.sameTime),
      origin: route ? plain.origin! : earlier.origin,
      destination: route ? plain.destination! : earlier.destination,
      date: plain.date ?? earlier.date,
      time: time ?? (sameTime ? null : earlier.time),
      leg: leg0 ?? earlier.leg,
    };
  }
  if (!plain.date) throw new Error(`No new date in "${text}". Send it like "R ABV-LOS 20th Dec 2pm" or "R 20 Dec".`);
  const leg = /\b(return|returning|back|coming back|2nd leg|second leg)\b/i.test(text)
    ? "return"
    : /\b(outbound|going|departure|1st leg|first leg)\b/i.test(text)
      ? "outbound"
      : null;
  return {
    sameTime: !time && /\bsame\s+time\b/i.test(text),
    origin: plain.origin && plain.destination ? plain.origin : null,
    destination: plain.origin && plain.destination ? plain.destination : null,
    date: plain.date,
    time,
    leg,
  };
}

/** The flight to change on a ticket: the only one, the one written, or the one on the new route. */
export function pickLegToChange(
  legs: { route: string }[],
  req: Pick<RescheduleRequest, "origin" | "destination" | "leg">
): number {
  if (legs.length === 1) return 0;
  if (req.leg === "outbound") return 0;
  if (req.leg === "return") return legs.length - 1;
  const ends = (route: string) => route.toUpperCase().match(/[A-Z]{3}/g) ?? [];
  if (req.origin && req.destination) {
    const same = legs.findIndex((l) => {
      const [from, to] = ends(l.route);
      return !!from && !!to && sameAirport(from, req.origin!) && sameAirport(to, req.destination!);
    });
    if (same >= 0) return same;
    const sameFrom = legs.findIndex((l) => sameAirport(ends(l.route)[0] ?? "", req.origin!));
    if (sameFrom >= 0) return sameFrom;
  }
  throw new Error(
    `This ticket has ${legs.length} flights (${legs.map((l) => l.route).join(", ")}). Say which one: "R return 22 Dec" or "R outbound 20 Dec", or give the route.`
  );
}
