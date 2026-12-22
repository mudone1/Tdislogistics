// The Daily Report for Air Peace, Aero, Ibom and Arik (TDIS, 2026-12-22):
// the bot downloads each portal's MCO file for the day and the site turns it
// into the day's sales report (Daily Report tab), as staff did by hand.
// Every night at 00:45 Lagos for the day before, and "daily report" (with a
// day: "daily report 21 Dec") in the control room. The control room gets one
// line per airline.

export interface DailyReportLine {
  airline: string;
  name: string;
  status?: "SAVED" | "PENDING_VERIFICATION";
  grandTotal?: number;
  ticketCount?: number;
  needsReview?: boolean;
  unknownStaff?: string[];
  balance?: number | null;
  duplicate?: boolean;
  error?: string;
  /** The site's report ("*AIR PEACE SALES RECORD FOR …*"), as posted to the deposit group. */
  reportText?: string;
}

export interface DailyReportResult {
  day: string;
  reports: DailyReportLine[];
  repeat?: boolean;
}

// The deposit group, "TDIS Airline deposits and More" (second number only).
export const DEPOSIT_GROUP = "120363199297503558@g.us";

/**
 * "bal update", "balance update", "balance update please", "bal update pls"
 * (TDIS, 2026-12-22). One line only: staff's own "Balance update -(…)"
 * posts, with the balances under it, are not a request.
 */
export function isBalanceUpdateRequest(text: string): boolean {
  return /^\s*(?:@\S+\s+)?bal(?:ance)?\s*update\s*(?:please|pls|plz|now)?\s*[.!?]*\s*$/i.test(text);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "daily report", "daily report 21 Dec", "daily report yesterday", "daily report 21/12". */
export function isDailyReportCommand(text: string): boolean {
  return /^\s*daily\s*report\b/i.test(text);
}

/** The day asked for, YYYY-MM-DD in Lagos; yesterday when none is written; null when it can't be read. */
export function readReportDay(text: string, now = new Date()): string | null {
  const rest = text.replace(/^\s*daily\s*report\b/i, "").trim().toLowerCase().replace(/[.,!]+$/, "");
  const lagos = new Date(now.getTime() + 60 * 60_000); // UTC+1, no summer time
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const back = (days: number) => {
    const d = new Date(lagos);
    d.setUTCDate(d.getUTCDate() - days);
    return iso(d);
  };
  if (!rest || rest === "yesterday") return back(1);
  if (rest === "today") return back(0);
  let day: number | null = null;
  let month: number | null = null;
  let year: number | null = null;
  const slash = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(rest);
  const words = /^(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?([a-z]{3,9})\.?(?:\s+(\d{4}))?$/.exec(rest) ?? /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(rest);
  if (slash) {
    day = Number(slash[1]);
    month = Number(slash[2]) - 1;
    year = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : null;
  } else if (words) {
    const [a, b] = /^\d/.test(words[1]!) ? [words[1]!, words[2]!] : [words[2]!, words[1]!];
    day = Number(a);
    month = MONTHS.indexOf(b.slice(0, 3));
    year = words[3] ? Number(words[3]) : null;
  } else if (/^\d{1,2}(?:st|nd|rd|th)?$/.test(rest)) {
    day = Number(rest.replace(/\D/g, ""));
    month = lagos.getUTCMonth();
  }
  if (day == null || month == null || month < 0 || month > 11 || day < 1 || day > 31) return null;
  let y = year ?? lagos.getUTCFullYear();
  // A day written without a year that would be in the future is last year's ("31 Dec" on 2 Jan).
  if (year == null && Date.UTC(y, month, day) > Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate())) y -= 1;
  const d = new Date(Date.UTC(y, month, day));
  if (d.getUTCDate() !== day) return null;
  return iso(d);
}

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

/** "22 Dec 2026" style for the heading. */
function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]![0]!.toUpperCase()}${MONTHS[m! - 1]!.slice(1)} ${y}`;
}

/** The deposit group's messages (TDIS, 2026-12-22): each airline's sales record, or why it's missing. */
export function salesReportMessages(r: DailyReportResult): string[] {
  return r.reports.map((x) =>
    x.reportText?.trim() ? x.reportText.trim() : `❌ *${x.name}* sales report for ${longDate(r.day)} couldn't be made${x.error ? `: ${x.error}` : "."}`
  );
}

/** The control room's message: one line per airline. */
export function dailyReportMessage(r: DailyReportResult): string {
  const lines = r.reports.map((x) => {
    if (x.error) return `❌ *${x.name}*: couldn't get the report. ${x.error}`;
    const bal = x.balance != null ? `\n   Balance ${naira(x.balance)}` : "";
    if (x.duplicate) return `✅ *${x.name}*: already in the Daily Report (same file)${bal}`;
    const money = `${naira(x.grandTotal ?? 0)}, ${x.ticketCount ?? 0} ticket${x.ticketCount === 1 ? "" : "s"}`;
    if (x.status === "SAVED") return `✅ *${x.name}*: saved, ${money}${bal}`;
    const why = x.unknownStaff?.length ? ` (staff code${x.unknownStaff.length === 1 ? "" : "s"} not known: ${x.unknownStaff.join(", ")})` : "";
    return `⚠️ *${x.name}*: ${money}, waiting for review in the Daily Report tab${why}${bal}`;
  });
  return [`📊 *Daily Report, ${longDate(r.day)}*`, ...lines].join("\n");
}
