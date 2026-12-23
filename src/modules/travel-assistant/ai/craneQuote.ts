import { AIRLINE_KEY_TO_DISPLAY_NAME } from "../core/airlines";
import type { FlightSearchResult } from "../core/types";
import { formatLeg, requestedCabins, type CabinBucket } from "../formatting/formatFlightResults";
import { FLYBRO_AIRLINES } from "../search/directBookingLinks";
import type { FailedAirline } from "../search/quoteSearch";

// "Q crane" (TDIS, 2026-12-23): a quote from the Crane agent portals only (Air
// Peace, Arik, Aero, Ibom), signed in, so it never comes back as a link. An
// airline whose portal is in use (a booking) is reported as waiting: the bot
// sends the others now and that one's fares once it is free.

export const CRANE_QUOTE_AIRLINES: readonly string[] = FLYBRO_AIRLINES;

/** The Crane airlines the request names, or all four. */
export function craneQuoteAirlines(named: readonly string[]): string[] {
  const chosen = CRANE_QUOTE_AIRLINES.filter((a) => named.includes(a));
  return chosen.length > 0 ? chosen : [...CRANE_QUOTE_AIRLINES];
}

/** The portals have Economy and Business only: premium means business there, as in a B. */
export function craneCabins(message: string): CabinBucket[] {
  const cabins = requestedCabins(message);
  return cabins.includes("Premium Eco") && !cabins.includes("Business") ? [...cabins, "Business"] : cabins;
}

const NOT_ON_ROUTE = /doesn'?t (?:fly|offer)|no flight scheduled/i;
// In use, no free browser, or still searching when the time ran out (that
// search goes on, and the next try picks up its answer).
const STILL_BUSY = /portal is busy|too many searches|timed out/i;

const names = (keys: readonly string[]) => {
  const n = keys.map((k) => AIRLINE_KEY_TO_DISPLAY_NAME[k] ?? k);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

/**
 * The quote below its header line, and the airlines still to come. `all`: the
 * leg before the time-of-day filter, so an airline flying at another time isn't
 * said to have no flight.
 */
export function craneQuoteText(
  airlines: readonly string[],
  leg: FlightSearchResult,
  all: FlightSearchResult & { failedAirlines: FailedAirline[] }
): { text: string; waiting: string[] } {
  const waiting = all.failedAirlines.filter((f) => STILL_BUSY.test(f.error)).map((f) => f.airline);
  const failed = all.failedAirlines.filter((f) => !STILL_BUSY.test(f.error) && !NOT_ON_ROUTE.test(f.error)).map((f) => f.airline);
  const notSold = all.failedAirlines.filter((f) => NOT_ON_ROUTE.test(f.error)).map((f) => f.airline);
  const priced = new Set(all.options.map((o) => o.airline));
  const none = airlines.filter((a) => !waiting.includes(a) && !failed.includes(a) && !notSold.includes(a) && !priced.has(AIRLINE_KEY_TO_DISPLAY_NAME[a] ?? a));
  const status: string[] = [];
  if (none.length > 0) status.push(`No flight with seats that day: ${names(none)}.`);
  if (notSold.length > 0) status.push(`${names(notSold)} ${notSold.length > 1 ? "don't" : "doesn't"} fly ${all.query.origin} to ${all.query.destination}.`);
  if (failed.length > 0) status.push(`Couldn't check ${names(failed)} just now. Please try again in a few minutes.`);
  if (waiting.length > 0) status.push(`Still waiting for ${names(waiting)} (site in use). I'll send the prices here once it's free.`);
  const parts: string[] = [];
  if (leg.options.length > 0) parts.push(formatLeg(leg, { boldAirlineNames: true }));
  if (status.length > 0) parts.push(status.join("\n"));
  return { text: parts.join("\n\n-----------------------\n\n"), waiting };
}
