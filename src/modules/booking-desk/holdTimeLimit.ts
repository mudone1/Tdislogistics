/**
 * Whether a hold's ticket time limit is very close, so staff get the
 * "times out in less than 5 minutes" warning (TDIS, 2026-12-21).
 *
 * ValueJet holds close to departure with plain 8X (about 10 minutes) and
 * stores an ISO time. VARS airlines (United, Enugu Air...) store the portal's
 * own "21Dec26 10:53", in Lagos time.
 */
export const CLOSE_TIME_LIMIT_MINUTES = 30;

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function timeLimitAt(holdExpiresAt: string | null | undefined): Date | null {
  const text = holdExpiresAt?.trim();
  if (!text) return null;
  const vars = /^(\d{1,2})\s*([A-Za-z]{3})\s*(\d{2,4})\s+(\d{1,2}):(\d{2})/.exec(text);
  if (vars) {
    const month = MONTHS.indexOf(vars[2]!.toUpperCase());
    if (month < 0) return null;
    const year = vars[3]!.length === 2 ? 2000 + Number(vars[3]) : Number(vars[3]);
    // Lagos is UTC+1 all year.
    return new Date(Date.UTC(year, month, Number(vars[1]), Number(vars[4]) - 1, Number(vars[5])));
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const t = new Date(text);
    return Number.isNaN(t.getTime()) ? null : t;
  }
  return null;
}

export function timeLimitIsClose(holdExpiresAt: string | null | undefined, now: Date = new Date()): boolean {
  const at = timeLimitAt(holdExpiresAt);
  return at != null && at.getTime() - now.getTime() <= CLOSE_TIME_LIMIT_MINUTES * 60_000;
}
