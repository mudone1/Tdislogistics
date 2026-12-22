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
  if (RETURN_WORD.test(text)) return returnElsewhere(text);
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

/**
 * "Los-abv 26th 8am return abv to phc 27th 1pm" (TDIS, 2026-12-22): a
 * "return" to somewhere other than where the trip started is two journeys,
 * not a round trip. Written on one line or two. Null for a real round trip
 * ("return 27th", "return abv-los 27th", "return to Lagos").
 */
function returnElsewhere(text: string): { shared: string; legs: Leg[] } | null {
  const lines = text.replace(/[*_~]/g, "").split(/\r?\n/);
  const at = lines.findIndex((l) => RETURN_WORD.test(l));
  if (at < 0) return null;
  const m = RETURN_WORD.exec(lines[at]!)!;
  const beforeOnLine = lines[at]!.slice(0, m.index).trim();
  const afterOnLine = lines[at]!.slice(m.index + m[0].length).replace(/^[\s:,-]+/, "").trim();
  // The way out: before "return" on its line, else the nearest line above with a route.
  let outText = beforeOnLine;
  let outLine = -1;
  let out = parseFlightQuery(outText);
  if (!(out.origin && out.destination)) {
    for (let i = at - 1; i >= 0; i--) {
      const r = parseFlightQuery(lines[i]!);
      if (r.origin && r.destination && r.origin !== r.destination) {
        out = r;
        outText = lines[i]!.trim();
        outLine = i;
        break;
      }
    }
  }
  if (!(out.origin && out.destination) || out.origin === out.destination) return null;
  // "return to PHC 27th": from where the way out lands.
  const backText = /^to\b/i.test(afterOnLine) ? `${out.destination} ${afterOnLine}` : afterOnLine;
  const back = parseFlightQuery(backText);
  if (!back.origin || !back.destination || back.origin === back.destination || !back.date) return null;
  if (back.origin === out.destination && back.destination === out.origin) return null; // a real round trip
  const shared = lines.filter((_, i) => i !== at && i !== outLine).join("\n").trim();
  return {
    shared,
    legs: [
      { origin: out.origin, destination: out.destination, text: outText },
      { origin: back.origin, destination: back.destination, text: backText },
    ],
  };
}
