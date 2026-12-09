import type { FlightSearchResult } from "../core/types";

// Time-of-day preference for flight searches ("ABV-LOS 16 Dec, afternoon").
// Filtering uses the flight's DEPARTURE time only:
//   morning    06:00 – 12:00   (12:00 itself counts as afternoon)
//   afternoon  12:00 – 18:00   (18:00 included)
//   evening    16:00 onwards   (overlaps afternoon on purpose)
export type TimeOfDay = "morning" | "afternoon" | "evening";

const WINDOWS: Record<TimeOfDay, { from: number; to: number; endInclusive: boolean; label: string }> = {
  morning: { from: 6 * 60, to: 12 * 60, endInclusive: false, label: "Morning flights only (6:00 AM – 12:00 PM)" },
  afternoon: { from: 12 * 60, to: 18 * 60, endInclusive: true, label: "Afternoon flights only (12:00 PM – 6:00 PM)" },
  evening: { from: 16 * 60, to: 24 * 60, endInclusive: false, label: "Evening flights only (from 4:00 PM)" },
};

export function timeWindowLabel(pref: TimeOfDay): string {
  return WINDOWS[pref].label;
}

// "13:20", "07:05", "1:20 PM", "1:20pm", "2026-12-16T13:20:00" -> minutes after midnight.
export function departureMinutes(time: string): number | null {
  const t = time.trim();
  const iso = t.match(/T(\d{2}):(\d{2})/);
  if (iso) return Number(iso[1]) * 60 + Number(iso[2]);
  const m = t.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap])?\.?\s*m?\.?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const ap = m[3]?.toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return h * 60 + min;
}

export function departsWithin(time: string, pref: TimeOfDay): boolean {
  const mins = departureMinutes(time);
  if (mins == null) return false; // unknown time: can't promise it's in the window
  const w = WINDOWS[pref];
  return mins >= w.from && (w.endInclusive ? mins <= w.to : mins < w.to);
}

const WORDS: { re: RegExp; pref: TimeOfDay }[] = [
  { re: /\bmorning\b/gi, pref: "morning" },
  { re: /\bafternoon\b/gi, pref: "afternoon" },
  { re: /\b(?:evening|night)\b/gi, pref: "evening" },
];
const RETURN_MARKER = /\b(?:return(?:ing)?|coming\s+back|come\s+back|back\s+on|back\s+to)\b/gi;

// Which time window applies to each direction. One preference (even if
// repeated) applies to both legs. Two different ones: the one written after
// the return wording is the return leg's, the other is the outbound's.
export function timePreferences(message: string): { outbound: TimeOfDay | null; return: TimeOfDay | null } {
  const hits: { pref: TimeOfDay; at: number }[] = [];
  for (const { re, pref } of WORDS) for (const m of message.matchAll(re)) hits.push({ pref, at: m.index ?? 0 });
  if (hits.length === 0) return { outbound: null, return: null };
  const distinct = [...new Set(hits.map((h) => h.pref))];
  if (distinct.length === 1) return { outbound: distinct[0], return: distinct[0] };

  hits.sort((a, b) => a.at - b.at);
  const markers = [...message.matchAll(RETURN_MARKER)].map((m) => m.index ?? 0);
  const firstMarker = markers.length ? markers[0] : -1;
  if (firstMarker >= 0) {
    const before = hits.filter((h) => h.at < firstMarker);
    const after = hits.filter((h) => h.at > firstMarker);
    const outbound = before.length ? before[before.length - 1].pref : null;
    const back = after.length ? after[0].pref : null;
    if (outbound && back) return { outbound, return: back };
    if (outbound) return { outbound, return: hits.find((h) => h.pref !== outbound)!.pref };
    if (back) return { outbound: hits.find((h) => h.pref !== back)!.pref, return: back };
  }
  // No return wording: first mentioned for the outbound, next different one for the return.
  return { outbound: hits[0].pref, return: hits.find((h) => h.pref !== hits[0].pref)!.pref };
}

// Keeps only the flights departing inside the window; `hidden` counts the
// flights that day outside it (so the reply can say other times exist).
export function applyTimePreference<T extends FlightSearchResult>(result: T, pref: TimeOfDay | null): { result: T; hidden: number } {
  if (!pref) return { result, hidden: 0 };
  const kept = result.options.filter((o) => departsWithin(o.departureTime, pref));
  return { result: { ...result, options: kept }, hidden: result.options.length - kept.length };
}
