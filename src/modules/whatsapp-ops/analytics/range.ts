// Date ranges for the analytics pages, always in Africa/Lagos time
// (UTC+1, no daylight saving). Every range is [from, to) in UTC instants,
// plus the equally long period just before it for comparisons.

export const RANGE_PRESETS = [
  "today",
  "yesterday",
  "last7",
  "last30",
  "thisMonth",
  "prevMonth",
  "custom",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export interface DateRange {
  preset: RangePreset;
  label: string;
  from: Date; // inclusive
  to: Date; // exclusive
  prevFrom: Date;
  prevTo: Date;
  bucket: "hour" | "day" | "month";
  fromDate: string; // YYYY-MM-DD (Lagos), for the date inputs
  toDate: string; // YYYY-MM-DD (Lagos), inclusive last day
}

const OFFSET = 60 * 60 * 1000;
const DAY = 24 * OFFSET;
const MAX_CUSTOM_DAYS = 366;

export class DateRangeError extends Error {}

// Lagos calendar date parts for an instant.
function lagosParts(d: Date): { y: number; m: number; day: number } {
  const l = new Date(d.getTime() + OFFSET);
  return { y: l.getUTCFullYear(), m: l.getUTCMonth(), day: l.getUTCDate() };
}

// UTC instant of 00:00 Lagos on the given Lagos calendar date.
function lagosMidnight(y: number, m: number, day: number): Date {
  return new Date(Date.UTC(y, m, day) - OFFSET);
}

export function lagosDateString(d: Date): string {
  const { y, m, day } = lagosParts(d);
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseDate(s: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const dt = lagosMidnight(y, m, d);
  // reject 2026-02-31 etc.
  return lagosDateString(dt) === s ? dt : null;
}

function bucketFor(ms: number): DateRange["bucket"] {
  if (ms <= 2 * DAY) return "hour";
  if (ms <= 120 * DAY) return "day";
  return "month";
}

function build(
  preset: RangePreset,
  label: string,
  from: Date,
  to: Date,
  prev?: { from: Date; to: Date },
): DateRange {
  const len = to.getTime() - from.getTime();
  const p = prev ?? { from: new Date(from.getTime() - len), to: from };
  return {
    preset,
    label,
    from,
    to,
    prevFrom: p.from,
    prevTo: p.to,
    bucket: bucketFor(len),
    fromDate: lagosDateString(from),
    toDate: lagosDateString(new Date(to.getTime() - 1)),
  };
}

export function resolveRange(
  preset: string | null | undefined,
  opts: { from?: string | null; to?: string | null; now?: Date } = {},
): DateRange {
  const now = opts.now ?? new Date();
  const { y, m, day } = lagosParts(now);
  const today = lagosMidnight(y, m, day);
  const tomorrow = new Date(today.getTime() + DAY);

  switch ((preset ?? "today") as RangePreset) {
    case "today":
      return build("today", "Today", today, tomorrow);
    case "yesterday":
      return build(
        "yesterday",
        "Yesterday",
        new Date(today.getTime() - DAY),
        today,
      );
    case "last7":
      return build(
        "last7",
        "Last 7 days",
        new Date(tomorrow.getTime() - 7 * DAY),
        tomorrow,
      );
    case "last30":
      return build(
        "last30",
        "Last 30 days",
        new Date(tomorrow.getTime() - 30 * DAY),
        tomorrow,
      );
    case "thisMonth": {
      const start = lagosMidnight(y, m, 1);
      const prevStart = lagosMidnight(y, m - 1, 1);
      // Compare month-to-date with the same number of days last month.
      const elapsed = tomorrow.getTime() - start.getTime();
      const prevEnd = new Date(
        Math.min(start.getTime(), prevStart.getTime() + elapsed),
      );
      return build("thisMonth", "This month", start, tomorrow, {
        from: prevStart,
        to: prevEnd,
      });
    }
    case "prevMonth": {
      const start = lagosMidnight(y, m - 1, 1);
      const end = lagosMidnight(y, m, 1);
      return build("prevMonth", "Previous month", start, end, {
        from: lagosMidnight(y, m - 2, 1),
        to: start,
      });
    }
    case "custom": {
      const from = parseDate(opts.from);
      const toDay = parseDate(opts.to);
      if (!from || !toDay)
        throw new DateRangeError(
          "Custom range needs from and to dates (YYYY-MM-DD)",
        );
      const to = new Date(toDay.getTime() + DAY);
      if (to <= from)
        throw new DateRangeError(
          "The end date must be on or after the start date",
        );
      if (to.getTime() - from.getTime() > MAX_CUSTOM_DAYS * DAY)
        throw new DateRangeError(
          `Custom ranges are limited to ${MAX_CUSTOM_DAYS} days`,
        );
      return build("custom", `${opts.from} → ${opts.to}`, from, to);
    }
    default:
      throw new DateRangeError("Unknown range");
  }
}

// Every bucket start in the range (Lagos-aligned), so charts show empty
// hours/days as zero instead of skipping them.
export function bucketStarts(range: DateRange): Date[] {
  const out: Date[] = [];
  if (range.bucket === "month") {
    let { y, m } = lagosParts(range.from);
    for (let t = lagosMidnight(y, m, 1); t < range.to;) {
      out.push(t);
      m += 1;
      if (m > 11) {
        m = 0;
        y += 1;
      }
      t = lagosMidnight(y, m, 1);
    }
    return out;
  }
  const step = range.bucket === "hour" ? OFFSET : DAY;
  for (let t = range.from.getTime(); t < range.to.getTime(); t += step)
    out.push(new Date(t));
  return out;
}
