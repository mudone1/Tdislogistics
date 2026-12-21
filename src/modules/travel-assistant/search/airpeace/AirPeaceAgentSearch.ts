import { chromium, type Browser } from "playwright";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../core/types";
import { searchAirPeace, type AirPeaceFlight } from "../../booking/airpeace/AirPeaceSearch";
import { StaffSignInNeeded } from "../../booking/airpeace/savedSession";
import { raiseSignInAlert, refreshSignIn, signInAlert, storedSignIn } from "../../booking/airpeace/sessionStore";
import { withBrowserSlot } from "../browserSlots";

/**
 * Air Peace quotes from TDIS's own agent portal, signed in once by a staff
 * member (TDIS, 2026-12-21). FlyBro stays as the fallback: used when there's no
 * sign-in, when it has run out (the control room is asked once), for London and
 * Premium Economy, and whenever the portal search fails.
 */

// Domestic airports the portal search is used for (both ends).
const DOMESTIC = new Set([
  "LOS", "ABV", "PHC", "ENU", "QOW", "CBQ", "BNI", "KAN", "ABB", "QUO", "QRW", "YOL", "MIU", "JOS",
  "SKO", "ILR", "AKR", "GMO", "KAD", "BCU", "ANA", "IBA",
]);

export type Cabin = "ECONOMY" | "BUSINESS";

/** Which portal searches a quote needs; null = FlyBro only. */
export function portalCabins(query: Pick<FlightSearchQuery, "origin" | "destination" | "cabins">): Cabin[] | null {
  if (!DOMESTIC.has(query.origin.toUpperCase()) || !DOMESTIC.has(query.destination.toUpperCase())) return null;
  const asked = query.cabins?.length ? query.cabins : ["Economy"];
  if (asked.some((c) => /premium/i.test(c))) return null; // the portal has no Premium cabin to pick
  const cabins: Cabin[] = [];
  if (asked.some((c) => /^eco/i.test(c))) cabins.push("ECONOMY");
  if (asked.some((c) => /business|first/i.test(c))) cabins.push("BUSINESS");
  return cabins.length ? cabins : null;
}

/** One quote line per flight number, with a fare class per cabin searched. */
export function toFlightOptions(byCabin: { cabin: Cabin; flights: AirPeaceFlight[] }[], date: string, finalFare: (portalFare: number) => number): FlightOption[] {
  const byFlight = new Map<string, FlightOption>();
  for (const { cabin, flights } of byCabin) {
    for (const f of flights) {
      if (f.stops > 0) continue;
      const fareClass: FareClassOption = {
        name: cabin === "BUSINESS" ? "Business" : "Economy",
        fare: finalFare(f.fare),
        currency: f.currency,
        soldOut: false,
        seatsLeft: null,
        refundPolicy: null,
        baggage: null,
      };
      const known = byFlight.get(f.flightNo);
      if (known) {
        known.fareClasses.push(fareClass);
        known.fare = Math.min(known.fare ?? Infinity, fareClass.fare as number);
        continue;
      }
      const minutes = (Date.parse(`${f.arrives}:00Z`) - Date.parse(`${f.departs}:00Z`)) / 60_000;
      byFlight.set(f.flightNo, {
        airline: "Air Peace",
        flightNumber: f.flightNo,
        departureTime: f.departs.slice(11, 16),
        arrivalTime: f.arrives.slice(11, 16),
        date,
        durationMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : null,
        fare: fareClass.fare,
        currency: f.currency,
        seatStatus: null,
        fareClasses: [fareClass],
        raw: `Air Peace portal ${f.flightNo} ${f.departs.slice(11, 16)}`,
      });
    }
  }
  return [...byFlight.values()].sort((a, b) => a.departureTime.localeCompare(b.departureTime));
}

let sharedBrowser: Browser | null = null;
async function browser(): Promise<Browser> {
  if (sharedBrowser?.isConnected()) return sharedBrowser;
  // AIRPEACE_BROWSER_CHANNEL=msedge for a run on a Windows computer (the server has Chromium).
  const channel = process.env.AIRPEACE_BROWSER_CHANNEL || undefined;
  sharedBrowser = await chromium.launch({ headless: true, channel, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  sharedBrowser.on("disconnected", () => (sharedBrowser = null));
  return sharedBrowser;
}

// The sign-in is written back at most this often (it keeps it from going stale).
const REFRESH_MS = 10 * 60_000;
let lastRefresh = 0;

// One portal search at a time: every search shares the one Air Peace session,
// and the portal keeps the current search in it. A quote that would wait
// longer than this gets FlyBro's fares instead.
export const MAX_TURN_WAIT_MS = 20_000;
let queue: Promise<unknown> = Promise.resolve();

export class PortalBusyError extends Error {
  constructor() {
    super("The Air Peace portal is busy with another search");
    this.name = "PortalBusyError";
  }
}

/** Runs after the searches already waiting; refused when its turn doesn't come in time. */
export function inTurn<T>(run: () => Promise<T>, maxWaitMs = MAX_TURN_WAIT_MS): Promise<T> {
  const before = queue;
  let timedOut = false;
  const mine = (async () => {
    const waited = await Promise.race([before.then(() => true, () => true), new Promise<false>((r) => setTimeout(() => r(false), maxWaitMs).unref?.())]);
    if (!waited) {
      timedOut = true;
      throw new PortalBusyError();
    }
    return run();
  })();
  // The next search waits for this one to finish (or for the one it was waiting on, when it gave up).
  queue = mine.catch(() => (timedOut ? before.catch(() => {}) : undefined));
  return mine;
}

async function searchPortal(query: FlightSearchQuery, cabins: Cabin[], finalFare: (fare: number) => number): Promise<FlightSearchResult> {
  const { state } = await storedSignIn();
  return inTurn(() => withBrowserSlot(`airpeace-agent ${query.origin}-${query.destination} ${query.date}`, async () => {
    const context = await (await browser()).newContext({ storageState: state, viewport: { width: 1400, height: 1000 } });
    try {
      // One after the other: the portal keeps the current search in the
      // session, so two at once could show one cabin's results as the other's.
      const page = await context.newPage();
      const byCabin: { cabin: Cabin; flights: Awaited<ReturnType<typeof searchAirPeace>> }[] = [];
      for (const cabin of cabins) {
        byCabin.push({ cabin, flights: await searchAirPeace(page, { from: query.origin, to: query.destination, dateISO: query.date, cabin }) });
      }
      if (Date.now() - lastRefresh > REFRESH_MS) {
        lastRefresh = Date.now();
        await refreshSignIn(await context.storageState()).catch((err) => console.warn(`[airpeace-agent] couldn't keep the sign-in: ${err}`));
      }
      return { query, options: toFlightOptions(byCabin, query.date, finalFare), searchedAt: new Date().toISOString() };
    } finally {
      await context.close().catch(() => {});
    }
  }));
}

/** The agent portal first; FlyBro when the portal can't be used or finds nothing. */
export function airPeaceAgentFirst(
  fallback: (query: FlightSearchQuery) => Promise<FlightSearchResult>,
  finalFare: (portalFare: number) => number,
  portal: typeof searchPortal = searchPortal
): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  return async (query) => {
    const cabins = portalCabins(query);
    if (!cabins) return fallback(query);
    const alert = await signInAlert().catch(() => null);
    if (alert) return fallback(query);
    const started = Date.now();
    try {
      const result = await portal(query, cabins, finalFare);
      if (result.options.length > 0) {
        console.log(`[airpeace-agent] ${query.origin}-${query.destination} ${query.date} ${cabins.join("+")}: ${result.options.length} flight(s) in ${Date.now() - started}ms`);
        return result;
      }
      console.log(`[airpeace-agent] ${query.origin}-${query.destination} ${query.date}: no flights on the portal, asking FlyBro`);
    } catch (err) {
      if (err instanceof StaffSignInNeeded && err.reason === "no-session") {
        // Never set up (or forgotten): nothing to tell the control room.
      } else if (err instanceof StaffSignInNeeded) {
        console.warn(`[airpeace-agent] sign-in needed: ${err.reason}`);
        await raiseSignInAlert(err.message).catch((e) => console.warn(`[airpeace-agent] couldn't save the alert: ${e}`));
      } else {
        console.warn(`[airpeace-agent] ${query.origin}-${query.destination} ${query.date} failed after ${Date.now() - started}ms, using FlyBro: ${err instanceof Error ? err.message : err}`);
      }
    }
    return fallback(query);
  };
}
