import { addDays } from "./bookingRequest";

// Future Fare (TDIS, 2026-12-27): "if the 10 days doesn't have a seat the bot
// should look for any available flight after; it is still future fare". The
// days are searched one after the other, from the 10th on.

export const FUTURE_FARE_DAYS = 14; // the 10th day and up to 13 after it
/** The bot waits 170 s for the whole answer, reading the message included. */
export const FUTURE_FARE_BUDGET_MS = 130_000;
/** No search is started with less time than this left. */
const MIN_SEARCH_MS = 15_000;

interface DayFlight {
  departureTime: string;
  price?: string | null;
  offer?: unknown;
  soldOut?: boolean;
  seatsLeft?: number | null;
}

/** A seat for everyone in Future Fare's own class; never another class. */
export function hasFutureSeat(f: DayFlight, seats: number): boolean {
  if (f.soldOut) return false;
  if (f.price == null) return !f.offer && f.seatsLeft == null; // some airlines' searches give no fares: left to the booking
  return f.seatsLeft == null || f.seatsLeft >= seats;
}

export type FutureDay<F> =
  | { kind: "open"; date: string; flights: F[] }
  | { kind: "none"; from: string; to: string }
  | { kind: "error"; date: string; error: string };

/** The first day, from `from` on, with a flight that has the seats. A failed search is said, never taken as "no seats". */
export async function firstFutureDay<F extends DayFlight>(
  from: string,
  seats: number,
  search: (date: string, limitMs: number) => Promise<{ flights: F[]; error?: string }>,
  now: () => number = Date.now
): Promise<FutureDay<F>> {
  const start = now();
  let longest = MIN_SEARCH_MS;
  let to = from;
  for (let i = 0; i < FUTURE_FARE_DAYS; i++) {
    const left = FUTURE_FARE_BUDGET_MS - (now() - start);
    if (i > 0 && left < longest) break; // the next one might not finish in time
    const date = addDays(from, i);
    const began = now();
    const day = await search(date, left);
    longest = Math.max(longest, now() - began);
    if (day.error) return { kind: "error", date, error: day.error };
    to = date;
    const flights = day.flights.filter((f) => hasFutureSeat(f, seats));
    if (flights.length > 0) return { kind: "open", date, flights };
  }
  return { kind: "none", from, to };
}
