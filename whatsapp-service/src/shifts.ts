// TDIS staff shifts (2026-12-18), Lagos time (UTC+1, no daylight saving).
// A login picked in the control room is kept until the shift it was picked
// in ends; the next booking after that asks for a login again.
//   Monday–Friday:      6AM–9AM, 9AM–5PM, 5PM–10PM, 10PM–6AM
//   Saturday, Sunday:   6AM–10AM, 10AM–2PM, 2PM–6PM, 6PM–10PM, 10PM–6AM
const WEEKDAY = [6, 9, 17, 22];
const WEEKEND = [6, 10, 14, 18, 22];
const LAGOS_OFFSET_MS = 3600_000;
const HOUR = 3600_000;

/** When the shift running at `now` ends. */
export function shiftEnd(now: Date = new Date()): Date {
  const lagos = new Date(now.getTime() + LAGOS_OFFSET_MS); // its UTC fields read as Lagos time
  for (let d = 0; d < 3; d++) {
    const midnight = Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() + d);
    const weekday = new Date(midnight).getUTCDay(); // 0 Sunday … 6 Saturday
    for (const h of weekday === 0 || weekday === 6 ? WEEKEND : WEEKDAY) {
      const t = midnight + h * HOUR - LAGOS_OFFSET_MS;
      if (t > now.getTime()) return new Date(t);
    }
  }
  return new Date(now.getTime() + 4 * HOUR); // never reached
}

/** "9:00 AM" / "10:00 PM", Lagos time. */
export function lagosTime(at: Date | number): string {
  return new Date(at).toLocaleTimeString("en-US", { timeZone: "Africa/Lagos", hour: "numeric", minute: "2-digit" });
}
