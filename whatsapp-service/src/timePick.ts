// Which listed flight a reply means (TDIS, 2026-12-20): the number in the
// list, or the time written any way: "7:30", "7.30", "730", "0730", "7 30",
// "7:30am", "7 a.m.", "7". Only a reply that is nothing but the choice counts,
// so "call me by 7" books nothing.

export type Pick = { index: number } | { unsure: number[] } | null;

interface Written {
  hour: number;
  minute: number | null; // null: only the hour was written
  half: "am" | "pm" | null;
  padded: boolean; // "07:30": morning, as on the 24-hour clock
  digits: number; // "730" is 3: no mark between the hour and the minutes; else 0
}

const FILLER = /\b(?:ok(?:ay)?|yes|pls|please|kindly|the|go\s+(?:with|for)|i\s+want|we\s+want|take|pick|choose|book|hold|for|flight|one|time|boss|sir|ma)\b/g;

function readTime(text: string): Written | null {
  const s = text
    .toLowerCase()
    .replace(/\bo['’]?\s*clock\b|\bhours?\b|\bhrs?\b/g, " ")
    .replace(/(\d)\s*(?:hrs?|hours?)\b/g, "$1 ")
    .replace(/\b(?:in\s+(?:the\s+)?)?morning\b/g, "am")
    .replace(/\b(?:in\s+(?:the\s+)?)?(?:afternoon|evening)\b|\bat\s+night\b|\bnight\b/g, "pm")
    .replace(/([ap])\s*\.?\s*m\b\.?/g, "$1m")
    .trim();
  const m = /^(?:(\d{1,2})\s*[:.;,h]\s*(\d{2})|(\d{1,2})\s+(\d{2})|(\d{1,2})(\d{2})|(\d{1,2}))\s*(am|pm)?[\s.!]*$/.exec(s);
  if (!m) return null;
  const h = m[1] ?? m[3] ?? m[5] ?? m[7];
  const min = m[2] ?? m[4] ?? m[6];
  const half = (m[8] as "am" | "pm" | undefined) ?? null;
  const hour = Number(h);
  const minute = min === undefined ? null : Number(min);
  if (hour > 23 || (minute ?? 0) > 59 || (half && hour === 0)) return null;
  return { hour, minute, half: hour > 12 ? null : half, padded: h.length === 2 && h[0] === "0", digits: m[5] ? m[5].length + 2 : 0 };
}

/** "07:30", "07:30 AM" as minutes of the day. */
function minutesOf(listed: string): number | null {
  const t = readTime(listed);
  if (!t) return null;
  const hour = t.half ? (t.hour % 12) + (t.half === "pm" ? 12 : 0) : t.hour;
  return hour * 60 + (t.minute ?? 0);
}

/** The listed times (24-hour or with AM/PM) and the reply. */
export function pickListed(reply: string, listed: string[]): Pick {
  // The bot's own line sent back: "2. 07:30 AM – ₦95,000".
  let s = reply.toLowerCase().replace(/@\S+/g, " ").trim().replace(/^\d{1,2}[.)]\s+(?=\d{1,2}:\d{2})/, "").replace(/\s+[–-]\s+.*$/, "");
  s = s.replace(FILLER, " ").replace(/\s+/g, " ").trim();

  // "2", "2.", "option 2", "no 2"
  const asOption = /^(?:(option|number|no\.?|#)\s*)?(\d{1,2})\s*[.)]?$/.exec(s);
  const option = asOption ? Number(asOption[2]) : 0;
  const inList = option >= 1 && option <= listed.length;
  if (asOption?.[1]) return inList ? { index: option - 1 } : null;

  const t = readTime(s.replace(/^(?:at|by)\s+/, "")); // "at 2" is the time, "2" the number
  if (!t) return inList ? { index: option - 1 } : null;

  const want = t.half ? [(t.hour % 12) + (t.half === "pm" ? 12 : 0)] : t.hour > 12 || t.hour === 0 || t.padded ? [t.hour] : [t.hour % 12, (t.hour % 12) + 12];
  const flights = listed.map((l, index) => ({ index, at: minutesOf(l) })).filter((f): f is { index: number; at: number } => f.at !== null);
  const inHour = flights.filter((f) => want.includes(Math.floor(f.at / 60)));
  const exact = inHour.filter((f) => f.at % 60 === (t.minute ?? 0));
  // "7" with flights at 7:30am and 7pm: either could be meant.
  const eitherHalf = t.minute === null && new Set(inHour.map((f) => Math.floor(f.at / 60))).size > 1;
  // "150" may be a price: only a flight at exactly 1:50 counts.
  const fits = ((exact.length > 0 && !eitherHalf) || (t.digits > 0 && !t.half) ? exact : inHour).map((f) => f.index);

  if (inList) {
    // A bare number is the number in the list. From 6 up it may be the hour
    // of another flight ("7" for 7:30): asked, so the wrong one isn't booked.
    const other = fits.filter((i) => i !== option - 1);
    return option >= 6 && other.length > 0 ? { unsure: [option - 1, ...other] } : { index: option - 1 };
  }
  if (fits.length === 0) return null;
  return fits.length === 1 ? { index: fits[0] } : { unsure: fits };
}

/** A reply that is only a time ("7 30", "0730", "7 a.m."). Not a bare number, nor "150", which may be a price. */
export function isOnlyTime(text: string): boolean {
  const t = readTime(text);
  return t !== null && (t.half !== null || (t.minute !== null && t.digits !== 3 && (t.digits === 0 || t.hour < 20)));
}
