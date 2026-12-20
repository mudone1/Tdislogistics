// What's normal for each hour of the day (Lagos time), learned from the last
// 28 days. Shared by the bot (risk checks) and the dashboard.

export interface HourCount {
  hour: string; // start of the hour, ISO (UTC)
  in: number;
  out: number;
}

export interface HourNormal {
  hour: number; // 0-23, Lagos
  days: number;
  inAverage: number; // this hour alone
  outAverage: number;
  inMedian: number; // with the hour before and after
  inP95: number;
  outMedian: number;
  outP95: number;
}

export interface Baseline {
  days: number; // days of history behind it
  learning: boolean;
  hours: HourNormal[];
}

const HOUR = 3600_000;
export const BASELINE_DAYS = 28;
export const LEARNING_DAYS = 14;
export const lagosHour = (d: Date) => new Date(d.getTime() + HOUR).getUTCHours();

const average = (v: number[]) => (v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : 0);

export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  return Math.round((s[lo] + (s[Math.ceil(at)] - s[lo]) * (at - lo)) * 10) / 10;
}

/**
 * `exclude`: hours with an open alert, so a spike never becomes the new
 * normal. The hour still running is left out, and hours with nothing recorded
 * count as 0. Each hour of the day also learns from the hour before and after.
 */
export function buildBaseline(rows: HourCount[], now: Date, exclude: Set<string> = new Set()): Baseline {
  const current = Math.floor(now.getTime() / HOUR) * HOUR;
  const start = current - BASELINE_DAYS * 24 * HOUR;
  const seen = new Map(rows.map((r) => [new Date(r.hour).getTime(), r]));
  const first = Math.max(start, Math.min(...seen.keys(), current));
  const samples = Array.from({ length: 24 }, () => ({ in: [] as number[], out: [] as number[] }));
  for (let t = first; t < current; t += HOUR) {
    if (exclude.has(new Date(t).toISOString())) continue;
    const s = samples[lagosHour(new Date(t))];
    s.in.push(seen.get(t)?.in ?? 0);
    s.out.push(seen.get(t)?.out ?? 0);
  }
  const days = Math.round(((current - first) / HOUR / 24) * 10) / 10;
  return {
    days,
    learning: days < LEARNING_DAYS,
    hours: samples.map((_, hour) => {
      const near = [samples[(hour + 23) % 24], samples[hour], samples[(hour + 1) % 24]];
      const ins = near.flatMap((s) => s.in);
      const outs = near.flatMap((s) => s.out);
      return { hour, days: samples[hour].in.length, inAverage: average(samples[hour].in), outAverage: average(samples[hour].out), inMedian: quantile(ins, 0.5), inP95: quantile(ins, 0.95), outMedian: quantile(outs, 0.5), outP95: quantile(outs, 0.95) };
    }),
  };
}
