// Air Peace, Aero Contractors, Arik Air and Ibom Air fares, read from
// FlyBro (flybro.app) — a Nigerian domestic fare-comparison site. Their own
// crane.aero booking sites show a Cloudflare check to automated browsers,
// so we don't search them directly.
//
// How FlyBro works (checked 2026-12-08):
//   POST /api/flights/search       starts a search for every airline on the
//                                  route (returns in ~10s; these four come
//                                  back as "pending" there).
//   POST /api/flights/live-prices  { ..., carriers: ["airpeace", ...] }
//                                  per carrier: none (not started) |
//                                  pending | ready (+ airline data) |
//                                  unavailable (no flights / no data).
// A cold search takes ~10s (Aero) to ~45s (Arik); repeat searches of the
// same route and date come back ready straight away.
//
// FlyBro shows the airline's base fare; the price the customer actually
// pays is higher, so each airline's fares get a percentage markup.

import { withEitherCode } from "../../../src/modules/travel-assistant/core/airportCodes";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";

const BASE_URL = "https://flybro.app/api";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export type FlyBroAirline = "AIRPEACE" | "AERO" | "ARIK" | "IBOM";

interface FlyBroCarrier {
  code: string; // FlyBro's carrier key
  label: string; // FlightOption.airline
  markupPercent: number;
  // Exact price from the FlyBro fare, used instead of the markup.
  finalFrom?: (flyBroPrice: number, query: FlightSearchQuery) => number;
}

// Markup (percent) added to every FlyBro fare to get the real price.
// Arik: not a markup, see arikFinalFare.
function markup(envName: string, fallback: number): number {
  const v = Number(process.env[envName]);
  return Number.isFinite(v) && process.env[envName]?.trim() ? v : fallback;
}

// Arik (arikair.com fare breakdowns, PHC-LOS 2026-12-11): FlyBro price =
// base fare + ₦2,000 tax + surcharge. Arik then adds ticket-based taxes of
// 5% and 7.5% of (base + surcharge), each rounded up to the naira.
// FlyBro 114,381 -> 128,430 and 142,952 -> 160,572, both exact.
export function arikFinalFare(flyBroPrice: number): number {
  const taxable = flyBroPrice - 2_000;
  return Math.round(flyBroPrice + Math.ceil(taxable * 0.05 - 1e-9) + Math.ceil(taxable * 0.075 - 1e-9));
}

// Aero (fare breakdowns 2026-12-11): FlyBro price = base fare + tax +
// surcharge. Aero adds a ticket-based tax of 5% of (base + surcharge).
// The tax differs by route: LOS-KAN 9,857 (exact breakdown), LOS-ABV 9,488
// (from FlyBro 100,988 -> 105,563), ABV-LOS 7,678 (agent portal, Premium
// Economy 148,388 -> 155,424, 2026-12-11). Other routes use 9,700, which is within
// about N20 of the real price for taxes in that range.
const AERO_ROUTE_TAX: Record<string, number> = { "LOS-KAN": 9_857, "LOS-ABV": 9_488, "ABV-LOS": 7_678 };
const AERO_DEFAULT_TAX = 9_700;
export function aeroFinalFare(flyBroPrice: number, query: Pick<FlightSearchQuery, "origin" | "destination">): number {
  const tax = AERO_ROUTE_TAX[`${query.origin}-${query.destination}`] ?? AERO_DEFAULT_TAX;
  return Math.round(flyBroPrice + Math.round((flyBroPrice - tax) * 0.05));
}

// Air Peace (fare breakdown ABV-LOS 2026-12-11): FlyBro price = base fare +
// N2,000 tax + surcharge (157,600 + 2,000 + 52,000 = 211,600). Air Peace adds
// 5% of (base + surcharge) and rounds the total to N100 (roundAirPeaceFare):
// 211,600 + 10,480 = 222,080 -> 222,100. The old flat 4.9% only matched at
// a FlyBro price near N100,000.
export function airPeaceFinalFare(flyBroPrice: number): number {
  return roundAirPeaceFare(flyBroPrice + (flyBroPrice - 2_000) * 0.05);
}

// Ibom (breakdowns ABV-LOS 2026-12-12, QI-559 and QI-553): FlyBro price =
// base + N2,000 tax + surcharge. Ibom adds 5% of (base + surcharge) + 7.5% of
// base, rounded up to N100. FlyBro gives no base, but it was ~51% of
// base + surcharge on both, so the tax is ~8.85% of (FlyBro - 2,000):
// 143,000 -> 155,500 and 200,100 -> 217,700, both exact. A route where the
// base share differs would be off: ~N150 per point of base share at N200k.
export function ibomFinalFare(flyBroPrice: number): number {
  return flyBroPrice + Math.ceil(((flyBroPrice - 2_000) * 0.0885) / 100 - 1e-9) * 100;
}

export const FLYBRO_CARRIERS: Record<FlyBroAirline, FlyBroCarrier> = {
  AIRPEACE: { code: "airpeace", label: "Air Peace", markupPercent: markup("FLYBRO_MARKUP_AIRPEACE", 0), finalFrom: airPeaceFinalFare },
  AERO: { code: "aero", label: "Aero Contractors", markupPercent: markup("FLYBRO_MARKUP_AERO", 0), finalFrom: aeroFinalFare },
  ARIK: { code: "arik", label: "Arik Air", markupPercent: markup("FLYBRO_MARKUP_ARIK", 0), finalFrom: arikFinalFare },
  IBOM: { code: "ibom", label: "Ibom Air", markupPercent: markup("FLYBRO_MARKUP_IBOM", 0), finalFrom: ibomFinalFare },
};

const ALL_CODES = Object.values(FLYBRO_CARRIERS).map((c) => c.code);

// How long one search waits for a carrier to turn "ready". Was 42s; timed
// live on cold routes (2026-12-14) Aero took 4-23s, Arik ~43s, Air Peace
// 36-82s and Ibom up to 111s, so the WhatsApp quote kept sending booking
// links for airlines that do fly the route. The WhatsApp quote now waits
// this long (quoteSearch AIRLINE_TIMEOUT_MS); the website page still gives
// up at FLYBRO_TIMEOUT_MS, while this poll carries on so a repeat search
// comes back ready.
const WAIT_MS = 150_000;
const POLL_EVERY_MS = 3_000;
// After the search has been started, a carrier still "none" this long is
// treated as not flying the route.
const NONE_GRACE_MS = 15_000;

interface FlyBroFare {
  fare_type?: string;
  price_value?: number;
  available?: boolean;
  available_seats?: number | string;
}
interface FlyBroFlight {
  departure_time?: string;
  arrival_time?: string;
  leave_date?: string;
  flight_number?: string;
  duration_minutes?: number;
  number_of_stops?: string | number;
  flight_type?: string | number;
  fares?: FlyBroFare[];
}
interface CarrierStatus {
  status: "none" | "pending" | "ready" | "unavailable" | string;
  airline?: { airline_name?: string; outbound?: FlyBroFlight[] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function requestBody(query: FlightSearchQuery, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    origin: query.origin,
    destination: query.destination,
    departure_date: query.date,
    trip_type: "oneway",
    adults: 1,
    children: 0,
    infants: 0,
    normalize: true,
    ...extra,
  });
}

async function post(path: string, body: string, timeoutMs: number): Promise<unknown> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": USER_AGENT, accept: "application/json" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`FlyBro ${path} HTTP ${res.status}`);
  return res.json();
}

// One shared poll per route and date: the four carriers' searches run at
// the same time and read the same statuses instead of each polling FlyBro.
interface RouteWatch {
  statuses: Map<string, CarrierStatus>;
  done: Promise<void>;
  startedSearchAt: number | null;
  // When FlyBro last answered a live-prices poll. "none" only means "no
  // flights" if FlyBro said so AFTER its search had time to run — when its
  // polls were timing out, "none" is just a stale answer (2026-12-10: Air
  // Peace / Ibom LOS-ABV were wrongly reported as "doesn't fly").
  lastOkAt: number | null;
}
const watches = new Map<string, RouteWatch>();

const isFinal = (s: CarrierStatus | undefined, watch: RouteWatch) =>
  !!s &&
  (s.status === "ready" ||
    s.status === "unavailable" ||
    // FlyBro gave up on this carrier (seen live after 140-170s): waiting
    // longer won't bring prices.
    s.status === "failed" ||
    (s.status === "none" &&
      watch.startedSearchAt !== null &&
      watch.lastOkAt !== null &&
      watch.lastOkAt - watch.startedSearchAt > NONE_GRACE_MS));

function watchRoute(query: FlightSearchQuery): RouteWatch {
  const key = `${query.origin}-${query.destination}-${query.date}`;
  const existing = watches.get(key);
  if (existing) return existing;

  const watch: RouteWatch = { statuses: new Map(), done: Promise.resolve(), startedSearchAt: null, lastOkAt: null };
  watch.done = (async () => {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      try {
        const data = (await post("/flights/live-prices", requestBody(query, { carriers: ALL_CODES }), 15_000)) as {
          carriers?: Record<string, CarrierStatus>;
        };
        for (const [code, status] of Object.entries(data.carriers ?? {})) watch.statuses.set(code, status);
        watch.lastOkAt = Date.now();
      } catch (err) {
        console.warn(`[flybro] live-prices ${key} failed:`, err instanceof Error ? err.message : err);
      }

      // Nothing started yet for some carrier: start FlyBro's search (once).
      const anyNone = ALL_CODES.some((c) => (watch.statuses.get(c)?.status ?? "none") === "none");
      if (anyNone && watch.startedSearchAt === null) {
        watch.startedSearchAt = Date.now();
        console.log(`[flybro] starting search ${key}`);
        post("/flights/search", requestBody(query), 60_000).catch((err) =>
          console.warn(`[flybro] search ${key} failed:`, err instanceof Error ? err.message : err)
        );
      }

      if (ALL_CODES.every((c) => isFinal(watch.statuses.get(c), watch))) break;
      await sleep(POLL_EVERY_MS);
    }
  })().finally(() => {
    // Keep the result briefly so the other carriers' calls can read it.
    setTimeout(() => watches.delete(key), 5_000);
  });
  watches.set(key, watch);
  return watch;
}

function applyMarkup(price: number, percent: number): number {
  return Math.round(price * (1 + percent / 100));
}

// Air Peace only: final fare to a ₦100 step. Under ₦10 past the last
// ₦100 rounds down, ₦10 or more rounds up (105,109 -> 105,100;
// 105,110 -> 105,200; 105,200 stays).
export function roundAirPeaceFare(fare: number): number {
  const whole = Math.round(fare);
  const rest = whole % 100;
  if (rest === 0) return whole;
  return rest < 10 ? whole - rest : whole - rest + 100;
}

// Price shown to the customer: markup, then Air Peace's rounding.
function finalFare(carrier: FlyBroCarrier, price: number, query: FlightSearchQuery): number {
  if (carrier.finalFrom) return carrier.finalFrom(price, query);
  const marked = applyMarkup(price, carrier.markupPercent);
  return carrier.code === "airpeace" ? roundAirPeaceFare(marked) : marked;
}

function toFlightOption(flight: FlyBroFlight, carrier: FlyBroCarrier, query: FlightSearchQuery): FlightOption | null {
  const departure = (flight.departure_time ?? "").slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(departure)) return null;
  const fareClasses: FareClassOption[] = (flight.fares ?? [])
    .filter((f) => typeof f.price_value === "number" && f.price_value > 0)
    .map((f) => {
      const seats = typeof f.available_seats === "number" ? f.available_seats : null;
      return {
        name: f.fare_type ?? "Economy",
        fare: finalFare(carrier, f.price_value as number, query),
        currency: "NGN",
        soldOut: f.available === false,
        seatsLeft: seats,
        refundPolicy: null,
        baggage: null,
      };
    });
  const bookable = fareClasses.filter((c) => !c.soldOut && c.fare != null).map((c) => c.fare as number);
  const stops = flight.number_of_stops ?? flight.flight_type;
  return {
    airline: carrier.label,
    flightNumber: flight.flight_number ?? null,
    departureTime: departure,
    arrivalTime: flight.arrival_time ? flight.arrival_time.slice(0, 5) : null,
    date: flight.leave_date ?? query.date,
    durationMinutes: typeof flight.duration_minutes === "number" ? flight.duration_minutes : null,
    fare: bookable.length > 0 ? Math.min(...bookable) : null,
    currency: "NGN",
    seatStatus: typeof stops === "string" && stops && !/direct|non-?stop/i.test(stops) ? stops : null,
    fareClasses,
    raw: `FlyBro ${carrier.code} ${flight.flight_number ?? ""} ${departure}`.trim(),
  };
}

// ─── Which airlines fly a route ─────────────────────────────────────────
// FlyBro's /flights/search lists only the airlines that fly the route
// (checked 2026-12-08: e.g. Arik on LOS-ABV but not LOS-ILR; Overland on
// ABV-QRW but not ABV-PHC). Arik and Overland quotes are a booking link
// only, shown on the routes they fly.
const ROUTE_TTL_MS = 30 * 60_000;
const routeAirlines = new Map<string, { codes: Promise<Set<string>>; expiresAt: number }>();

function airlinesOnRoute(query: FlightSearchQuery): Promise<Set<string>> {
  const key = `${query.origin}-${query.destination}-${query.date}`;
  const cached = routeAirlines.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.codes;
  const codes = (post("/flights/search", requestBody(query), 20_000) as Promise<{ flights?: Record<string, unknown> }>).then(
    (data) => new Set(Object.keys(data.flights ?? {}))
  );
  routeAirlines.set(key, { codes, expiresAt: Date.now() + ROUTE_TTL_MS });
  codes.catch(() => routeAirlines.delete(key));
  return codes;
}

const LINK_ONLY: Record<"ARIK" | "OVERLAND", { code: string; label: string }> = {
  ARIK: { code: "arik", label: "Arik Air" },
  OVERLAND: { code: "overland_airways", label: "Overland Airways" },
};

// Succeeds with no fares when the airline flies the route (the quote then
// shows its booking link); throws "doesn't fly" when it doesn't.
export function flyBroRouteCheck(airline: "ARIK" | "OVERLAND"): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  const { code, label } = LINK_ONLY[airline];
  return withEitherCode(async (query) => {
    const codes = await airlinesOnRoute(query);
    if (!codes.has(code)) {
      throw new Error(`${label} doesn't fly ${query.origin} to ${query.destination} (not listed on FlyBro)`);
    }
    return { query, options: [], searchedAt: new Date().toISOString() };
  });
}

// Air Peace international (TDIS, 2026-12-19): the same fares as domestic.
// FlyBro knows airports, not cities, and Air Peace flies to both Heathrow and
// Gatwick, so "London" searches both. Connections are many domestic flights
// feeding one long flight: the cheapest few are enough.
const LONDON = ["LGW", "LHR"];
const MAX_CONNECTIONS = 3;

// Where Air Peace's London flights touch Nigeria. FlyBro calls every flight
// "Direct", connections included, and never names the stop.
const LONDON_FLIGHT_HUB: Record<string, string> = { "7575": "ABV", "7576": "ABV", "7578": "LOS", "7579": "LOS" };

// "Direct" for one flight number; "1 stop via ABV" for "P4-7128 - P4-7576".
// The city is left out when the flight isn't one listed above.
export function airPeaceStops(flightNumber: string | null): string | null {
  if (!flightNumber) return null;
  const flights = flightNumber.split(" - ");
  if (flights.length === 1) return "Direct";
  const stops = flights.length - 1;
  const hub = stops === 1 ? flights.map((f) => LONDON_FLIGHT_HUB[f.replace(/\D/g, "").slice(-4)]).find(Boolean) : undefined;
  return `${stops} stop${stops > 1 ? "s" : ""}${hub ? ` via ${hub}` : ""}`;
}

export function fewConnections(options: FlightOption[]): FlightOption[] {
  const connecting = options
    .filter((o) => / - /.test(o.flightNumber ?? ""))
    .sort((a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity))
    .slice(0, MAX_CONNECTIONS);
  return options.filter((o) => !/ - /.test(o.flightNumber ?? "") || connecting.includes(o));
}

export function airPeaceSearcher(search = flyBroSearcher("AIRPEACE")): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  return async (query) => {
    const airports = (code: string) => (code.toUpperCase() === "LON" ? LONDON : [code]);
    const pairs = airports(query.origin).flatMap((origin) => airports(query.destination).map((destination) => ({ ...query, origin, destination })));
    if (pairs.length === 1 && !pairs.some((p) => [p.origin, p.destination].some((c) => LONDON.includes(c.toUpperCase())))) {
      const result = await search(query);
      return { ...result, options: result.options.map((o) => ({ ...o, seatStatus: o.seatStatus ?? airPeaceStops(o.flightNumber) })) };
    }
    const settled = await Promise.allSettled(pairs.map((p) => search(p)));
    const options = settled.flatMap((r) => (r.status === "fulfilled" ? fewConnections(r.value.options) : [])).map((o) => ({ ...o, seatStatus: airPeaceStops(o.flightNumber) }));
    if (options.length === 0) {
      // A search that didn't load wins over "doesn't fly": the flights may exist.
      const reasons = settled.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
      throw reasons.find((e) => !/doesn't fly/.test(String(e))) ?? reasons[0] ?? new Error("Air Peace gave no fares");
    }
    return { query, options, searchedAt: new Date().toISOString() };
  };
}

export function flyBroSearcher(airline: FlyBroAirline): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  const carrier = FLYBRO_CARRIERS[airline];
  return withEitherCode(async (query) => {
    const watch = watchRoute(query);
    const deadline = Date.now() + WAIT_MS + 1_000;
    // Return as soon as this carrier is settled; don't wait for the others.
    while (!isFinal(watch.statuses.get(carrier.code), watch) && Date.now() < deadline) {
      const settled = await Promise.race([watch.done.then(() => true), sleep(500).then(() => false)]);
      if (settled) break;
    }

    const status = watch.statuses.get(carrier.code);
    // Not settled in time (still loading, or FlyBro stopped answering): a
    // failure, never "doesn't fly".
    if (!status || !isFinal(status, watch)) {
      throw new Error(`${carrier.label} prices didn't load on FlyBro in time (status: ${status?.status ?? "no answer"})`);
    }
    if (status.status === "failed") {
      throw new Error(`${carrier.label} prices couldn't be read on FlyBro (status: failed)`);
    }
    if (status.status !== "ready") {
      throw new Error(`${carrier.label} doesn't fly ${query.origin} to ${query.destination} on ${query.date} (no flight scheduled on FlyBro)`);
    }

    const options = (status.airline?.outbound ?? [])
      .filter((f) => !f.leave_date || f.leave_date === query.date)
      .map((f) => toFlightOption(f, carrier, query))
      .filter((o): o is FlightOption => o !== null && o.fareClasses.length > 0);
    if (options.length === 0) {
      throw new Error(`${carrier.label} doesn't fly ${query.origin} to ${query.destination} on ${query.date} (no flight scheduled on FlyBro)`);
    }
    console.log(`[flybro] ${carrier.code} ${query.origin}-${query.destination} ${query.date}: ${options.length} flight(s), +${carrier.markupPercent}%`);
    return { query, options, searchedAt: new Date().toISOString() };
  });
}
