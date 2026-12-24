import { AIRPORT_ALIASES } from "./aliases";
import { spellOutAnambra } from "./anambra";
import { parseFlightQuery } from "./parseFlightQuery";

/** Is this airport named in the text (its code or a city/airport name for it)? */
export function airportNamedIn(code: string, text: string): boolean {
  const t = ` ${spellOutAnambra(text).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return Object.entries(AIRPORT_ALIASES).some(([name, c]) => c === code && t.includes(` ${name.toLowerCase()} `)) || t.includes(` ${code.toLowerCase()} `);
}

/**
 * The AI sometimes swaps similar cities (TDIS, 2026-12-16: "Lagos Asaba"
 * searched as LOS-ABV). When the airport it gives isn't named anywhere in
 * the message but the plain reader found one that is, the plain one wins.
 */
export function correctAirportsFromText(e: { origin?: string | null; destination?: string | null }, rawMessage: string): void {
  const plain = parseFlightQuery(rawMessage);
  // CHE is how staff write Anambra, not an airport code the airlines know.
  for (const key of ["origin", "destination"] as const) if (e[key]?.toUpperCase() === "CHE") e[key] = "ANA";
  for (const key of ["origin", "destination"] as const) {
    const ai = e[key]?.toUpperCase();
    const read = plain[key];
    if (!ai || !read || ai === read) continue;
    if (!airportNamedIn(ai, rawMessage) && airportNamedIn(read, rawMessage)) {
      console.warn(`[assistant] AI read ${key} ${ai}, but the message names ${read}: using ${read}`);
      e[key] = read;
    }
  }
}
