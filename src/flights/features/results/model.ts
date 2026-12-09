// The flight search's own flight model. Providers map their raw data into this, so
// pages never depend on scraper output. Fields marked for booking are what
// the future booking phase (features/booking) needs to place a hold.
export type Cabin = "Economy" | "Premium Eco" | "Business";

export interface FlightOffer {
  id: string;
  /** Which provider produced it ("connector", "mock"). */
  provider: string;
  /** Connector airline key (ENUGU, VALUEJET, ...): needed for booking. */
  airlineKey: string;
  airline: string;
  flightNumber: string | null;
  origin: string;
  destination: string;
  date: string; // YYYY-MM-DD
  departure: string; // HH:MM
  arrival: string | null; // HH:MM
  durationMinutes: number | null;
  /** null = the airline didn't say. */
  stops: number | null;
  via: string | null;
  cabin: Cabin;
  /** Exact fare class name from the airline: needed for booking. */
  fareClass: string | null;
  /** Adult fare in whole naira. */
  fare: number;
  currency: string;
  seatsLeft: number | null;
  /** Next fare up in the same cabin, shown when only 1–2 seats are left at `fare`. */
  nextFare: number | null;
  baggage: string | null;
  refundPolicy: string | null;
}

/** An airline that flies the route but can't be priced automatically. */
export interface OnRequestAirline {
  airlineKey: string;
  airline: string;
}

/** One line of the /api/flights/search stream. */
export type SearchStreamEvent =
  | { type: "start"; leg: LegKey; airlines: string[]; onRequest: OnRequestAirline[] }
  | { type: "airline"; leg: LegKey; airlineKey: string; offers: FlightOffer[] }
  | { type: "airline-error"; leg: LegKey; airlineKey: string; message: string }
  | { type: "on-request"; leg: LegKey; airline: OnRequestAirline }
  | { type: "done"; leg: LegKey }
  | { type: "error"; message: string };

/** Position of the flight in the journey: 0 = first flight. */
export type LegKey = number;

export type SortKey = "cheapest" | "earliest" | "fastest";

export function sortOffers(offers: FlightOffer[], key: SortKey): FlightOffer[] {
  const time = (o: FlightOffer) => o.departure;
  const dur = (o: FlightOffer) => o.durationMinutes ?? Number.MAX_SAFE_INTEGER;
  const cmp: Record<SortKey, (a: FlightOffer, b: FlightOffer) => number> = {
    cheapest: (a, b) => a.fare - b.fare || time(a).localeCompare(time(b)),
    earliest: (a, b) => time(a).localeCompare(time(b)) || a.fare - b.fare,
    fastest: (a, b) => dur(a) - dur(b) || a.fare - b.fare,
  };
  return [...offers].sort(cmp[key]);
}

/** Cheapest offer per airline, cheapest airline first (the comparison graphic). */
export function cheapestPerAirline(offers: FlightOffer[]): FlightOffer[] {
  const best = new Map<string, FlightOffer>();
  for (const o of offers) {
    const cur = best.get(o.airline);
    if (!cur || o.fare < cur.fare || (o.fare === cur.fare && o.departure < cur.departure)) best.set(o.airline, o);
  }
  return sortOffers([...best.values()], "cheapest");
}
