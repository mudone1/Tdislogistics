// ValueJet's KIU "ByPass" terminal (kiu.click/bypass/): the commands staff
// type to book on hold, and readers for what the terminal prints back.
// Taken from a staff screen recording of a real booking (2026-12-12):
//
//   123DECABVLOS            availability: 1 + DDMMM + from + to
//   02L1                    sell: 0 + seats + class + line number
//   -ABDULWAHAB/MUHAMMED    one name per passenger: -SURNAME/FIRST
//   AP08140962303           phone
//   APE-MUHAMMED@GMAIL.COM  email
//   8X2300                  ticket time limit (HHMM)
//   RFMUHAMMED              received from: the staff login's first name
//   ER                      end and redisplay: saves, prints the PNR (*MIIBMR)
//   IE                      itinerary: a red "ITINERARY * MIIBMR" link opens it
//   WS                      price: PASSENGER/TYPE/FARE/TAX/FEE/PER PSGR, TOTALS
//
// Everything here is plain text in, text out, so it can be tested without
// the portal; ValueJetTerminalBookOnHold.ts does the typing.

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "2026-12-23" → "23DEC". */
export function kiuDate(isoDate: string): string {
  const [, m, d] = isoDate.split("-").map(Number);
  return `${String(d).padStart(2, "0")}${MONTHS[m - 1]}`;
}

export function availabilityCommand(isoDate: string, from: string, to: string): string {
  return `1${kiuDate(isoDate)}${from.toUpperCase()}${to.toUpperCase()}`;
}

export interface KiuOption {
  line: number;
  flight: string; // "VK203"
  from: string;
  to: string;
  departure: string; // "06:30"
  arrival: string;
  classes: string; // "J2 CC W9 D5 S9 B9 H9 K7 L5 MC NC OC QC TC"
  segments: number; // 1 = direct; more = a connection
}

const OPTION_RE = /^\s*(\d{1,2})\s+([A-Z0-9]{2})\s+(\d{1,4})\s+(.*?)\s+([A-Z]{3})\s+([A-Z]{3})\s+(\d{2}:\d{2})\s+(\d{2}:\d{2})/;
const SEGMENT_RE = /^\s+([A-Z0-9]{2})\s+(\d{1,4})\s+(.*?)\s+([A-Z]{3})\s+([A-Z]{3})\s+(\d{2}:\d{2})\s+(\d{2}:\d{2})/;
const CLASSES_ONLY_RE = /^\s+((?:[A-Z](?:C|\d{1,2})\s*)+)$/;

/** Reads the numbered flight list printed by an availability command. */
export function parseAvailability(text: string): KiuOption[] {
  const options: KiuOption[] = [];
  let current: KiuOption | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^>\s?/, " ");
    const opt = OPTION_RE.exec(line);
    if (opt) {
      current = {
        line: Number(opt[1]),
        flight: `${opt[2]}${opt[3]}`,
        classes: opt[4].trim(),
        from: opt[5],
        to: opt[6],
        departure: opt[7],
        arrival: opt[8],
        segments: 1,
      };
      options.push(current);
      continue;
    }
    if (!current) continue;
    const seg = SEGMENT_RE.exec(line);
    if (seg) {
      // A connecting flight's next leg: the option now ends where it does.
      current.segments++;
      current.to = seg[5];
      current.arrival = seg[7];
      continue;
    }
    const more = CLASSES_ONLY_RE.exec(line);
    if (more && current.segments === 1) current.classes = `${current.classes} ${more[1].trim()}`;
  }
  return options;
}

/** The direct flight leaving at the asked time (or, failing that, in the same hour). */
export function pickOption(options: KiuOption[], from: string, to: string, departure?: string): KiuOption | null {
  const direct = options.filter((o) => o.segments === 1 && o.from === from.toUpperCase() && o.to === to.toUpperCase());
  if (!departure) return direct.length === 1 ? direct[0] : null;
  const want = departure.slice(0, 5);
  const exact = direct.find((o) => o.departure === want);
  if (exact) return exact;
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const sameHour = direct.filter((o) => o.departure.slice(0, 2) === want.slice(0, 2));
  sameHour.sort((a, b) => Math.abs(toMin(a.departure) - toMin(want)) - Math.abs(toMin(b.departure) - toMin(want)));
  return sameHour[0] ?? null;
}

// ValueJet's classes, cheapest first within each cabin (from the TDIS team):
// business C then J; premium D then W; economy is S and everything below
// it, T the cheapest and S the dearest. A class shows seats left ("L5",
// 9 = nine or more) or C when closed.
export type KiuCabin = "ECONOMY" | "PREMIUM" | "BUSINESS";
export const CABIN_CLASSES: Record<KiuCabin, string[]> = {
  ECONOMY: ["T", "Q", "O", "N", "M", "L", "K", "H", "B", "S"],
  PREMIUM: ["D", "W"],
  BUSINESS: ["C", "J"],
};

/** The cabin's classes on a flight, cheapest first, with seats left (0 = closed). */
export function cabinFares(classes: string, cabin: KiuCabin = "ECONOMY"): { code: string; seats: number }[] {
  const seats = new Map<string, number>();
  for (const m of classes.matchAll(/\b([A-Z])(C|\d{1,2})\b/g)) seats.set(m[1], m[2] === "C" ? 0 : Number(m[2]));
  return CABIN_CLASSES[cabin].map((code) => ({ code, seats: seats.get(code) ?? 0 }));
}

/** The cheapest open class with enough seats for everyone. */
export function cheapestClass(classes: string, seatsNeeded: number, cabin: KiuCabin = "ECONOMY"): string | null {
  return cabinFares(classes, cabin).find((f) => f.seats >= seatsNeeded)?.code ?? null;
}

export function sellCommand(seats: number, classCode: string, line: number): string {
  return `0${seats}${classCode}${line}`;
}

function kiuText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function nameCommand(lastName: string, firstName: string): string {
  // A two-word surname keeps its space: ValueJet accepts "-OKAFOR NWOSU/CHINEDU EMEKA"
  // (TDIS, 2026-12-14), so nothing is joined.
  return `-${kiuText(lastName)}/${kiuText(firstName)}`;
}

/** Boys are MSTR, girls MISS, on a child's or infant's name. */
function youngTitle(title: string | null | undefined): string {
  return /^(miss|ms|mrs)\b/i.test((title ?? "").trim()) ? "MISS" : "MSTR";
}

/** A child (2 to 11), in their own seat: "-ONUMAEGBU/ESTHER MISS CHD" (TDIS, 2026-12-19). */
export function childNameCommand(lastName: string, firstName: string, title?: string | null): string {
  return `${nameCommand(lastName, firstName)} ${youngTitle(title)} CHD`;
}

/**
 * An infant (under 2) on the lap of adult number `adult`:
 * "-I/ONUMAEGBU/KINGDAVID MSTR*P1" (TDIS, 2026-12-19).
 */
export function infantNameCommand(lastName: string, firstName: string, title: string | null | undefined, adult: number): string {
  return `-I/${kiuText(lastName)}/${kiuText(firstName)} ${youngTitle(title)}*P${adult}`;
}

/**
 * The infant's date of birth on the saved booking (TDIS, 2026-12-22), after
 * the first ER: "4INFT/ONUMAEGBU/KINGDAVID26APR26/P1", then 6, then ER.
 */
export function infantSsrCommand(lastName: string, firstName: string, dateOfBirth: string, adult: number): string {
  const [y, m, d] = dateOfBirth.split("-").map(Number);
  return `4INFT/${kiuText(lastName)}/${kiuText(firstName)}${String(d).padStart(2, "0")}${MONTHS[m - 1]}${String(y % 100).padStart(2, "0")}/P${adult}`;
}

/** "+234 803 123 4567", "2348031234567", "8031234567" → "08031234567". */
export function localPhone(phone: string): string {
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("234")) d = d.slice(3);
  if (!d.startsWith("0")) d = `0${d}`;
  return d;
}

export function phoneCommand(phone: string): string {
  return `AP${localPhone(phone)}`;
}

export function emailCommand(email: string): string {
  return `APE-${email.trim().toUpperCase()}`;
}

/**
 * On every ValueJet booking (TDIS, 2026-12-22): "40THS/PURGE/" and the date
 * exactly a year after the booking day (Lagos), e.g. booked 22 Dec 2026 →
 * "40THS/PURGE/22DEC27". 29 Feb → 28 Feb the next year.
 */
export function purgeCommand(now: Date = new Date()): string {
  const lagos = new Date(now.getTime() + 60 * 60_000); // Lagos is UTC+1
  const y = lagos.getUTCFullYear() + 1;
  const m = lagos.getUTCMonth();
  const d = Math.min(lagos.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
  return `40THS/PURGE/${String(d).padStart(2, "0")}${MONTHS[m]}${String(y % 100).padStart(2, "0")}`;
}

/**
 * Ticket time limit. A flight on a later day: 23:00 today. A flight today:
 * one hour from now (Lagos time), never past 23:59.
 */
export function timeLimitCommand(flightIsoDate: string, now: Date = new Date()): string {
  const lagos = new Date(now.getTime() + 60 * 60_000); // Lagos is UTC+1
  const today = lagos.toISOString().slice(0, 10);
  const inAnHour = new Date(lagos.getTime() + 60 * 60_000);
  const hourFromNow = inAnHour.toISOString().slice(0, 10) === today ? inAnHour.toISOString().slice(11, 16).replace(":", "") : "2359";
  // A later-day flight booked after 22:00 still gets at least an hour.
  if (flightIsoDate > today) return `8X${hourFromNow > "2300" ? hourFromNow : "2300"}`;
  return `8X${hourFromNow}`;
}

/**
 * A flight leaving within the hour can't take an hour's time limit: plain
 * "8X" holds it for about 10 minutes instead (TDIS, 2026-12-15).
 * departureTime: "HH:MM" Lagos time on flightIsoDate.
 */
export function leavesWithinAnHour(flightIsoDate: string, departureTime: string | null | undefined, now: Date = new Date()): boolean {
  const m = /^(\d{1,2}):(\d{2})/.exec(departureTime ?? "");
  if (!m) return false;
  const departs = Date.parse(`${flightIsoDate}T${m[1].padStart(2, "0")}:${m[2]}:00+01:00`);
  return Number.isFinite(departs) && departs - now.getTime() < 60 * 60_000;
}

/**
 * The ticket time limit the terminal shows ("TX ABV 2300/25DEC-FRI"), as
 * "25DEC26 23:00" (Lagos time). Null when it shows none.
 */
export function readTimeLimit(text: string, now: Date = new Date()): string | null {
  const m = /\bTX\s+[A-Z]{3}\s+(\d{2})(\d{2})\/(\d{2})([A-Z]{3})\b/.exec(text);
  const month = m ? MONTHS.indexOf(m[4]!) : -1;
  if (!m || month < 0) return null;
  const lagos = new Date(now.getTime() + 60 * 60_000);
  // No year is shown: a limit in January, set in December, is next year's.
  const year = lagos.getUTCFullYear() + (month < lagos.getUTCMonth() ? 1 : 0);
  return `${m[3]}${m[4]}${String(year).slice(2)} ${m[1]}:${m[2]}`;
}

export function receivedFromCommand(staffFirstName: string): string {
  return `RF${kiuText(staffFirstName).split(" ")[0] || "TDIS"}`;
}

/** The PNR from the ER display ("... 1655/12DEC26   *MIIBMR") or the IE line ("ITINERARY * MIIBMR"). */
export function readPnr(text: string): string | null {
  const m = /ITINERARY\s*\*\s*([A-Z0-9]{6})\b/.exec(text) ?? /\*\s?([A-Z0-9]{6})\s*$/m.exec(text);
  return m ? m[1] : null;
}

/**
 * The whole booking's price from WS: the TOTALS line's last figure. Each line
 * above it already covers everyone of that type, whatever its "PER PSGR"
 * heading says (one adult ABV-GWI 261499, two 522998, both on one ADT line),
 * so 2 adults and 2 children read ADT 501998, CHD 409000, TOTALS 910998
 * (TDIS, 2026-12-26: the caption had given the adults' line alone). With no
 * TOTALS line, the lines are added up.
 */
export function readBookingTotal(text: string): number | null {
  const figure = (value: string) => Number(value.replace(/,/g, ""));
  const totals = Array.from(text.matchAll(/TOTALS\s+\d+\s+[\d.,]+\s+[\d.,]+\s+[\d.,]+\s+([\d.,]+)/g)).pop();
  const lines = Array.from(text.matchAll(/^>?\s*\d+\.\s*\S.*?\s[A-Z][A-Z0-9]{2}\s+[\d.,]+\s+[\d.,]+\s+[\d.,]+\s+([\d.,]+)/gm));
  const total = totals ? figure(totals[1]) : lines.reduce((sum, m) => sum + figure(m[1]), 0);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/** True when a sell reply confirms the seats ("VK203 L 23DEC WE ABVLOS SS2"). */
export function sellConfirmed(text: string, seats: number): boolean {
  return new RegExp(`\\b(?:SS|HK|KK)${seats}\\b`).test(text);
}

// ── Opening a ticket (TDIS steps, 2026-12-12) ───────────────────────────
//   *SJZYUR   show the booking
//   X1        cancel flight 1: "OK - FARE DELETED, SSR ARE DELETED"
//   6         "OK"
//   ER        save: the issued ticket stays (TKT/ET ...), the flight is gone
// A return trip has two flights: the same again for the second one.

/** The flight lines of a booking display ("1  VK321 D 13DEC SU PHCABV HK1  1005 1115"). */
export function bookingSegments(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.replace(/^>\s?/, "")).filter((l) => /^\s*\d+\s+VK\s?\d{2,4}\s+[A-Z]\s+\d{2}[A-Z]{3}\b/.test(l)).map((l) => l.trim());
}

/** An issued e-ticket on the booking ("TKT/ET 6880300225988 ..."). */
export function issuedTicketNumbers(text: string): string[] {
  return Array.from(text.matchAll(/TKT\/ET\s+(\d{10,14})/g), (m) => m[1]);
}

export function retrieveCommand(pnr: string): string {
  return `*${pnr.trim().toUpperCase()}`;
}
