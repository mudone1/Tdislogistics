import { prisma } from "../../../airline-connectors/storage/prismaClient";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../core/types";
import { OVERLAND_AIRPORTS } from "../../search/overland/overlandSite";
import { HELPER_STALE_MS, helperSilentFor } from "./overlandHelperState";
import { cheapestFare, type SeenFlight } from "./overlandRules";

// Overland fares for a quote (TDIS, 2026-12-24). The connector asks; the helper
// on the TDIS office computer reads the flight list in its visible Edge
// window, signed in with a free login, and answers. The question and answer are
// one short-lived app_config row. Nothing is ever chosen or held for a quote.
//
// When Overland shows its security check, the quote stops there: the bot never
// touches the check and nobody is called for a mere quote. Quotes then rest
// for half an hour, so bookings aren't made harder by them.

const MODULE = "overland";
const PREFIX = "quote:";
const REST_KEY = "quotes-rest-until";
const REST_MS = 30 * 60_000;
const TAKEN_WITHIN_MS = 35_000; // not picked up by then: the helper is on a booking
const ANSWER_WITHIN_MS = 100_000;

type Asked = Pick<FlightSearchQuery, "origin" | "destination" | "date">;
type Row = { state: "waiting" | "taken"; at: number; query: Asked } | { state: "done"; flights?: SeenFlight[]; error?: string };

export interface QuoteStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** Changes it only if it is still `from`. */
  swap(key: string, from: string, to: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  list(prefix: string): Promise<{ key: string; value: string }[]>;
}

const dbStore: QuoteStore = {
  get: async (key) => (await prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key } } }))?.value ?? null,
  set: async (key, value) => void (await prisma.appConfig.upsert({ where: { module_key: { module: MODULE, key } }, update: { value }, create: { module: MODULE, key, value } })),
  swap: async (key, from, to) => (await prisma.appConfig.updateMany({ where: { module: MODULE, key, value: from }, data: { value: to } })).count === 1,
  remove: async (key) => void (await prisma.appConfig.deleteMany({ where: { module: MODULE, key } })),
  list: async (prefix) => (await prisma.appConfig.findMany({ where: { module: MODULE, key: { startsWith: prefix } }, orderBy: { createdAt: "asc" } })).map((r) => ({ key: r.key, value: r.value })),
};

const parse = (v: string | null): Row | null => {
  try {
    return v ? (JSON.parse(v) as Row) : null;
  } catch {
    return null;
  }
};

/** The flight list as quote lines: the cheapest open fare of each cabin, as a booking would take. */
export function toOptions(flights: SeenFlight[], date: string): FlightOption[] {
  return flights.map((f) => {
    const classes: FareClassOption[] = (["ECONOMY", "PREMIUM"] as const).flatMap((cabin) => {
      const fare = cheapestFare(f, cabin);
      return fare ? [{ name: cabin === "ECONOMY" ? "Economy" : "Premium Economy", fare: fare.price, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null }] : [];
    });
    return {
      airline: "Overland Airways", flightNumber: f.number || null, departureTime: f.departureTime, arrivalTime: null, date, durationMinutes: null,
      fare: classes.length ? Math.min(...classes.map((c) => c.fare!)) : null, currency: "NGN", seatStatus: null, fareClasses: classes, raw: `Overland ${f.number} ${f.departureTime}`,
    };
  });
}

/** The connector's side: asks the helper and waits for the fares. */
export async function askHelper(query: Asked, store: QuoteStore = dbStore, silentFor: () => Promise<number> = () => helperSilentFor(), pollMs = 1_000, takenWithinMs = TAKEN_WITHIN_MS): Promise<SeenFlight[]> {
  if ((await silentFor()) > HELPER_STALE_MS) throw new Error("The Overland computer is off");
  if (Number(await store.get(REST_KEY)) > Date.now()) throw new Error("Overland showed its security check a short while ago; its quotes are resting");
  const asked = Date.now();
  const key = `${PREFIX}${asked}-${Math.random().toString(36).slice(2, 8)}`;
  await store.set(key, JSON.stringify({ state: "waiting", at: asked, query: { origin: query.origin, destination: query.destination, date: query.date } }));
  try {
    while (Date.now() - asked < ANSWER_WITHIN_MS) {
      await new Promise((r) => setTimeout(r, pollMs));
      const row = parse(await store.get(key));
      if (row?.state === "done") {
        if (row.error || !row.flights) throw new Error(row.error ?? "Overland's flights couldn't be read");
        return row.flights;
      }
      if (row?.state !== "taken" && Date.now() - asked > takenWithinMs) throw new Error("The Overland computer is busy with a booking");
    }
    throw new Error("Overland's flights didn't come in time");
  } finally {
    await store.remove(key).catch(() => {});
  }
}

/** Every Overland search: FlyBro's route check, or the real fares when the quote asks for them. */
export function overlandSearcher(routeCheck: (q: FlightSearchQuery) => Promise<FlightSearchResult>, ask: (q: Asked) => Promise<SeenFlight[]> = (q) => askHelper(q)) {
  return async (query: FlightSearchQuery): Promise<FlightSearchResult> => {
    if (query.purpose !== "portal") return routeCheck(query);
    const [from, to] = [query.origin.toUpperCase(), query.destination.toUpperCase()];
    if (from === to || !OVERLAND_AIRPORTS.has(from) || !OVERLAND_AIRPORTS.has(to)) throw new Error(`Overland Airways doesn't fly ${from} to ${to}`);
    const flights = await ask({ origin: from, destination: to, date: query.date });
    console.log(`[overland] ${from}-${to} ${query.date}: ${flights.length} flight(s) from the TDIS computer`);
    return { query, options: toOptions(flights, query.date), searchedAt: new Date().toISOString() };
  };
}

export class QuoteStopped extends Error {} // the security check, or the site refusing the connection

/** The helper's side: answers one waiting quote; false when there is none. */
export async function answerOneQuote(read: (q: Asked) => Promise<SeenFlight[]>, store: QuoteStore = dbStore): Promise<boolean> {
  for (const { key, value } of await store.list(PREFIX)) {
    const row = parse(value);
    if (row?.state !== "waiting" || Date.now() - row.at > TAKEN_WITHIN_MS) {
      const at = row && row.state !== "done" ? row.at : Number(key.slice(PREFIX.length).split("-")[0]);
      if (!row || !(Date.now() - at < 2 * ANSWER_WITHIN_MS)) await store.remove(key); // left behind by a restart
      continue;
    }
    if (!(await store.swap(key, value, JSON.stringify({ ...row, state: "taken" })))) continue;
    let done: Row;
    try {
      done = { state: "done", flights: await read(row.query) };
    } catch (err) {
      if (err instanceof QuoteStopped) await store.set(REST_KEY, String(Date.now() + REST_MS));
      done = { state: "done", error: err instanceof Error ? err.message.slice(0, 300) : String(err) };
    }
    await store.swap(key, JSON.stringify({ ...row, state: "taken" }), JSON.stringify(done)); // gone if nobody waits any more
    return true;
  }
  return false;
}
