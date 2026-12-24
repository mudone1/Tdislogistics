import type { FlightSearchQuery, FlightSearchResult } from "./types";

// Anambra's airport is changing code from ANA to CHE, one airline at a time
// (TDIS, 2026-12-24: United's site has only CHE, Air Peace only ANA). TDIS
// keeps ANA for itself; on each airline's site the bot uses the one offered.
const SAME_AIRPORT: string[][] = [["ANA", "CHE"]];

/** Every code an airline may use for this airport, the one given first. */
export function airlineCodes(code: string): string[] {
  const c = code.toUpperCase();
  const all = SAME_AIRPORT.find((s) => s.includes(c));
  return all ? [c, ...all.filter((x) => x !== c)] : [c];
}

export const sameAirport = (a: string, b: string): boolean => airlineCodes(a).includes(b.toUpperCase());

/** The code to use from the ones a site offers, or null when it has none of them. */
export const offeredCode = (code: string, offered: string[]): string | null =>
  airlineCodes(code).find((c) => offered.some((o) => o.toUpperCase() === c)) ?? null;

type Search = (query: FlightSearchQuery) => Promise<FlightSearchResult>;

/**
 * For a site that can't be asked which code it has: an airport with two codes
 * is searched under both at once, and the one with flights is used. When
 * neither has any, a search that failed is told before "doesn't fly".
 */
export function withEitherCode(search: Search): Search {
  return async (query) => {
    const pairs = airlineCodes(query.origin).flatMap((origin) => airlineCodes(query.destination).map((destination) => ({ ...query, origin, destination })));
    if (pairs.length === 1) return search(query);
    const tries = await Promise.allSettled(pairs.map((p) => search(p)));
    const answers = tries.flatMap((t) => (t.status === "fulfilled" ? [t.value] : []));
    const best = answers.find((a) => a.options.length > 0);
    if (best) return { ...best, query };
    const reasons = tries.flatMap((t) => (t.status === "rejected" ? [t.reason] : []));
    const failed = reasons.find((r) => !/doesn't fly/.test(String(r)));
    if (failed) throw failed;
    if (answers[0]) return { ...answers[0], query };
    throw reasons[0];
  };
}
