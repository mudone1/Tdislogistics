import { findAirlineNames } from "../../flights/lib/airlines";

// One booking message for passengers in different cabins (TDIS, 2026-12-20):
//
//   Abv los 12pm 20th Dec
//   Business class: Elijah Friday
//   Economy
//   AKINBO Oluwatosin Osamudiame
//   Ireoluwa Abimbola Giwa-Osagie
//
// is two bookings. This file only cuts up the text (the WhatsApp service uses
// it too); cabinSplit.ts reads each part.

export type Cabin = "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";

const CABIN = "(?:economy|premium|business|first\\s*class)(?:\\s+(?:economy|class|cabin|seats?))*";
const cabinOf = (word: string): Cabin => (/^first/i.test(word) ? "FIRST" : /^business/i.test(word) ? "BUSINESS" : /^premium/i.test(word) ? "PREMIUM" : "ECONOMY");
const RETURN_WORD = /\b(?:return(?:ing)?|round\s*trip|com(?:e|ing)\s+back|outbound|inbound)\b/i;

const PRICE_LINE = /^\s*(?:(?:economy|premium economy|business)\s*\|\s*)?\d{1,2}:\d{2}\s*[AP]M\b.*@\s?[\d,]+/i;

/**
 * The bot's quote names economy beside business since 2026-12-30 ("Economy |
 * 07:00 AM @98,000"). In a list of prices that is a choice on offer, not
 * passengers in economy, so the word is taken out, as it was before. A price
 * line on its own, with names under it, keeps its cabin.
 */
export function withoutQuotedEconomy(text: string): string {
  const lines = text.split(/\r?\n/);
  return lines
    .map((l, i) => (PRICE_LINE.test(l) && (PRICE_LINE.test(lines[i - 1] ?? "") || PRICE_LINE.test(lines[i + 1] ?? "")) ? l.replace(/^\s*economy\s*\|\s*/i, "") : l))
    .join("\n");
}

/** Every cabin the text names, once each. */
export function cabinsIn(text: string): Cabin[] {
  return [...new Set([...withoutQuotedEconomy(text).matchAll(new RegExp(`\\b${CABIN}\\b`, "gi"))].map((m) => cabinOf(m[0])))];
}

export interface CabinSection {
  cabin: Cabin;
  text: string;
}

const CLOCK = /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|hrs?|hours?)\b|\b\d{1,2}:\d{2}\b/gi;

/**
 * The text cut into one section per cabin, plus what is written for everyone
 * (the route, the date). Null when it names fewer than two cabins, or when it
 * isn't clear who is in which: those are read as one request, as before.
 */
export function splitCabins(text: string): { shared: string; sections: CabinSection[] } | null {
  if (cabinsIn(text).length < 2) return null;
  const lines: string[] = [];
  for (const line of withoutQuotedEconomy(text).replace(/[*_~]/g, "").split(/\r?\n/)) {
    if (cabinsIn(line).length < 2) {
      lines.push(line);
      continue;
    }
    // "economy or premium" is a choice for the same people, not two bookings.
    if (new RegExp(`\\b${CABIN}\\s*(?:or|/)\\s*${CABIN}\\b`, "i").test(line)) return null;
    // "Elijah Friday business, Tosin Akinbo economy"
    lines.push(...line.split(/[,;]|\s+(?:and|&)\s+/i));
  }

  const shared: string[] = [];
  const sections: { cabin: Cabin; lines: string[]; bare: boolean }[] = [];
  const before: string[] = []; // lines ahead of the first cabin heading
  let current: { cabin: Cabin; lines: string[]; bare: boolean } | null = null;
  let headings = 0;
  for (const line of lines) {
    const cabins = cabinsIn(line);
    if (cabins.length === 0) {
      if (current) current.lines.push(line);
      else {
        shared.push(line);
        if (headings === 0) before.push(line);
      }
      continue;
    }
    // A cabin per flight of a round trip, not per passenger: legCabins() reads that.
    if (cabins.length > 1 || RETURN_WORD.test(line)) return null;
    const plain = findAirlineNames(line).rest.replace(CLOCK, " ").replace(/^[\s\d.):\-–]+/, "").trim();
    const lead = new RegExp(`^${CABIN}\\b[\\s:.\\-–]*`, "i").exec(plain);
    if (lead) {
      current = { cabin: cabins[0], lines: [line], bare: plain.length === lead[0].length };
      sections.push(current);
      headings++;
    } else if (new RegExp(`\\b${CABIN}[\\s).]*$`, "i").test(plain)) {
      if (/\d/.test(line)) {
        // "Abv los 20 Dec business": the trip for everyone, then the business passengers.
        shared.push(line.replace(new RegExp(`\\b${CABIN}\\b`, "i"), " "));
        current = { cabin: cabins[0], lines: [cabins[0].toLowerCase()], bare: true };
        sections.push(current);
        headings++;
      } else {
        // "Elijah Friday - business": that passenger only.
        sections.push({ cabin: cabins[0], lines: [line], bare: false });
        current = null;
      }
    } else {
      return null;
    }
  }

  // The cabin written under the names instead of above them.
  const last = sections.at(-1)!;
  const under = headings === sections.length && last.bare && last.lines.slice(1).every((l) => !l.trim()) && before.some((l) => l.trim()) && shared.length === before.length;
  const out: CabinSection[] = under
    ? sections.map((s, i) => ({ cabin: s.cabin, text: [...(i === 0 ? before : sections[i - 1].lines.slice(1)), s.lines[0]].join("\n").trim() }))
    : sections.map((s) => ({ cabin: s.cabin, text: s.lines.join("\n").trim() }));
  if (new Set(out.map((s) => s.cabin)).size < 2 || out.some((s) => RETURN_WORD.test(s.text))) return null;
  return { shared: under ? "" : shared.join("\n").trim(), sections: out };
}
