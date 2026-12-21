import { parseFlightQuery } from "../travel-assistant/parser/parseFlightQuery";

// A multi-city booking message (TDIS, 2026-12-21):
//
//   B
//   Mr Shokare Daisy
//   Warri - Lagos Dec 26th 12:35pm
//   Lagos - Abuja Jan 2nd 10:50am
//   Enugu Air
//
// is one one-way booking per journey. A second line with the route reversed is
// a round trip and stays one booking, as before. This file only cuts up the
// text (the WhatsApp service uses it too); legSplit.ts reads each part.

const RETURN_WORD = /\b(?:return(?:ing)?|round\s*trip|com(?:e|ing)\s+back)\b/i;

export interface Leg {
  origin: string;
  destination: string;
  text: string;
}

/**
 * The journeys, each on its own line with its route and date, and the lines
 * for all of them (names, airline, contact). Null when there are fewer than
 * two, or when it is a round trip: those are read as one request.
 */
export function splitLegs(text: string): { shared: string; legs: Leg[] } | null {
  if (RETURN_WORD.test(text)) return null;
  const shared: string[] = [];
  const legs: Leg[] = [];
  for (const line of text.replace(/[*_~]/g, "").split(/\r?\n/)) {
    const read = parseFlightQuery(line);
    if (read.origin && read.destination && read.origin !== read.destination && read.date) legs.push({ origin: read.origin, destination: read.destination, text: line.trim() });
    else shared.push(line);
  }
  if (legs.length < 2) return null;
  const [a, b] = legs;
  if (legs.length === 2 && a.origin === b.destination && a.destination === b.origin) return null;
  return { shared: shared.join("\n").trim(), legs };
}
