import { chromium, type BrowserContext, type Page } from "playwright";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../core/types";
import { isAbroad, NIGERIAN_DOMESTIC_AIRPORT_CODES } from "../../core/nigerianAirports";
import { searchAirPeace, type AirPeaceFlight } from "../../booking/airpeace/AirPeaceSearch";
import { StaffSignInNeeded } from "../../booking/airpeace/savedSession";
import { clearSignInAlert, raiseSignInAlert, refreshSignIn, signInAlert, storeSignIn, storedSignIn, type SignInAlert } from "../../booking/airpeace/sessionStore";
import { CRANE_PORTALS, craneBrowserChannel, type CraneAirline } from "../../booking/crane/cranePortals";
import { firstOpenFare, type ClassRow } from "../../booking/crane/craneFares";
import { craneSignIn, LoginInUse, recentlyUnanswered, type CraneLogin } from "../../booking/crane/craneSignIn";
import { isLoginBusy, whileBusy } from "../../booking/airpeace/busyLogins";
import { withBrowserSlot } from "../browserSlots";
import { oneBrowser, warm } from "../sharedBrowser";
import { loginKey, releaseLogin, whileBorrowed, type Borrower } from "../../booking/heldChange";

/**
 * Air Peace, Aero, Ibom and Arik quotes from TDIS's own agent portals (all on
 * Crane), in Microsoft Edge (TDIS, 2026-12-21). The bot uses the saved
 * session; when it has run out it signs in with a staff member's saved login
 * (airline connector page). FlyBro stays the fallback: no session and no
 * login, international routes and Premium Economy, a busy portal, nothing
 * found, or any failure. A refused login or a security check stops the portal
 * for that airline and the control room is told once.
 */

// Nigerian airports. The portal search is used when at least one end is one
// of them: domestic, and routes abroad like Accra-Lagos on Ibom (TDIS,
// 2026-12-23). A place the portal doesn't sell finds nothing, and FlyBro is
// asked as before.
const DOMESTIC = NIGERIAN_DOMESTIC_AIRPORT_CODES;

export type Cabin = "ECONOMY" | "BUSINESS";

/** Which portal searches a quote needs; null = FlyBro only. */
export function portalCabins(query: Pick<FlightSearchQuery, "origin" | "destination" | "cabins">): Cabin[] | null {
  if (!DOMESTIC.has(query.origin.toUpperCase()) && !DOMESTIC.has(query.destination.toUpperCase())) return null;
  const asked = query.cabins?.length ? query.cabins : ["Economy"];
  // The portal has no Premium cabin: Premium alone goes to FlyBro; asked with
  // others (the site and "Q" ask every cabin), the portal gives Economy and
  // Business. It once skipped the portal for every such search (TDIS, 2026-12-21).
  const cabins: Cabin[] = [];
  if (asked.some((c) => /^eco/i.test(c))) cabins.push("ECONOMY");
  if (asked.some((c) => /business|first/i.test(c))) cabins.push("BUSINESS");
  return cabins.length ? cabins : null;
}

/** One quote line per flight number, with a fare class per cabin searched. */
export function toFlightOptions(
  byCabin: { cabin: Cabin; flights: AirPeaceFlight[] }[],
  date: string,
  finalFare: (portalFare: number) => number,
  airlineName = "Air Peace",
  airline: CraneAirline = "AIRPEACE"
): FlightOption[] {
  const byFlight = new Map<string, FlightOption>();
  for (const { cabin, flights } of byCabin) {
    for (const f of flights) {
      if (f.stops > 0) continue;
      const name = cabin === "BUSINESS" ? "Business" : "Economy";
      const classes: FareClassOption[] = [];
      if (f.classes?.length) {
        // The fare the booking would take (TDIS rules: cheapest economy;
        // business 25 kg, then the cheapest 30 kg), with its seats left; and
        // Future Fare's own class (Y or J), named apart (2026-12-22).
        const row = firstOpenFare(f.classes, cabin, airline, null, isAbroad(f.from, f.to));
        classes.push(row ? fareRow(name, row, finalFare, f.currency) : { ...fareRow(name, null, finalFare, f.currency), soldOut: true });
        const only = cabin === "BUSINESS" ? "J" : "Y";
        const own = f.classes.filter((r) => r.cls === only).sort((a, b) => a.price - b.price);
        if (own.length) classes.push(fareRow(`${name} ${only}`, own.find((r) => r.seats > 0) ?? null, finalFare, f.currency));
      } else {
        classes.push({ name, fare: finalFare(f.fare), currency: f.currency, soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null });
      }
      const fareClass = classes[0]!;
      const known = byFlight.get(f.flightNo);
      if (known) {
        known.fareClasses.push(...classes);
        if (fareClass.fare != null) known.fare = Math.min(known.fare ?? Infinity, fareClass.fare);
        continue;
      }
      const minutes = (Date.parse(`${f.arrives}:00Z`) - Date.parse(`${f.departs}:00Z`)) / 60_000;
      byFlight.set(f.flightNo, {
        airline: airlineName,
        flightNumber: f.flightNo,
        departureTime: f.departs.slice(11, 16),
        arrivalTime: f.arrives.slice(11, 16),
        date,
        durationMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : null,
        fare: fareClass.fare,
        currency: f.currency,
        seatStatus: null,
        fareClasses: classes,
        raw: `${airlineName} portal ${f.flightNo} ${f.departs.slice(11, 16)}`,
      });
    }
  }
  return [...byFlight.values()].sort((a, b) => a.departureTime.localeCompare(b.departureTime));
}

/** One fare line from a portal row; a closed class (or none) is sold out. */
function fareRow(name: string, row: ClassRow | null, finalFare: (portalFare: number) => number, currency: string): FareClassOption {
  return {
    name,
    fare: row ? finalFare(row.price) : null,
    currency,
    soldOut: !row,
    seatsLeft: row ? row.seats : 0,
    refundPolicy: null,
    baggage: row?.baggageKg != null ? `${row.baggageKg}KG` : null,
  };
}

const browser = oneBrowser(() => chromium.launch({ headless: true, channel: craneBrowserChannel(), args: ["--no-sandbox", "--disable-setuid-sandbox"] }));

/** Opens Edge before the first quote needs it. */
export const warmCraneBrowser = () => warm(browser);

// The sign-in is written back at most this often (it keeps it from going stale).
const REFRESH_MS = 10 * 60_000;
const lastRefresh = new Map<CraneAirline, number>();

// One portal search at a time per airline: every search shares that airline's
// session, and the portal keeps the current search in it. A quote that would
// wait longer than this gets FlyBro's fares instead.
export const MAX_TURN_WAIT_MS = 20_000;
const queues = new Map<string, Promise<unknown>>();

export class PortalBusyError extends Error {
  constructor() {
    super("The airline's portal is busy with another search");
    this.name = "PortalBusyError";
  }
}

/** Runs after the searches already waiting (same lane); refused when its turn doesn't come in time. */
export function inTurn<T>(run: () => Promise<T>, maxWaitMs = MAX_TURN_WAIT_MS, lane = "AIRPEACE"): Promise<T> {
  const before = queues.get(lane) ?? Promise.resolve();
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
  queues.set(lane, mine.catch(() => (timedOut ? before.catch(() => {}) : undefined)));
  return mine;
}

/** Waits until nobody has the airline's portal, without taking a place in its line: bookings go first. */
export async function laneFree(lane: string, maxWaitMs: number): Promise<void> {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    const current = queues.get(lane);
    if (!current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const free = await Promise.race([
      current.then(() => true, () => true),
      new Promise<false>((r) => (timer = setTimeout(() => r(false), Math.max(0, until - Date.now())))),
    ]);
    clearTimeout(timer);
    if (!free) throw new PortalBusyError();
    if (queues.get(lane) === current) return; // nobody joined the line meanwhile
  }
}

// A quote can need up to four portals, all at once: with two at a time Ibom,
// third in line, missed a quote by 3 seconds (TDIS, 2026-12-24). The other
// browser slots stay free for ordinary quotes (browserSlots.ts).
const MAX_PORTAL_QUOTES = 4;
let portalQuotes = 0;
const portalQuoteLine: (() => void)[] = [];
async function withPortalQuote<T>(run: () => Promise<T>): Promise<T> {
  if (portalQuotes >= MAX_PORTAL_QUOTES) await new Promise<void>((r) => portalQuoteLine.push(r));
  else portalQuotes++;
  try {
    return await run();
  } finally {
    const next = portalQuoteLine.shift();
    if (next) next(); // hands its place on
    else portalQuotes--;
  }
}

/** A staff member's saved login for this airline (airline connector page), or null. */
export type LoginSource = (airline: CraneAirline) => Promise<CraneLogin | null>;

async function searchCabins(page: Page, airline: CraneAirline, query: FlightSearchQuery, cabins: Cabin[]) {
  // One after the other: the portal keeps the current search in the session.
  const byCabin: { cabin: Cabin; flights: AirPeaceFlight[] }[] = [];
  for (const cabin of cabins) {
    byCabin.push({ cabin, flights: await searchAirPeace(page, { from: query.origin, to: query.destination, dateISO: query.date, cabin }, airline) });
  }
  return byCabin;
}

async function searchPortal(
  airline: CraneAirline,
  query: FlightSearchQuery,
  cabins: Cabin[],
  finalFare: (fare: number) => number,
  loginFor: LoginSource,
  freeLogins?: FreeLoginSource
): Promise<FlightSearchResult> {
  const savedSignIn = () => storedSignIn(airline).catch((err) => {
    if (err instanceof StaffSignInNeeded) return null;
    throw err;
  });
  const tag = `${CRANE_PORTALS[airline].configModule}-agent`;
  const search = () => inTurn(
    () =>
      withBrowserSlot(`${tag} ${query.origin}-${query.destination} ${query.date}`, async () => {
        // Read now, not before the wait: a booking ahead may have signed in again.
        const saved = await savedSignIn();
        // This search shares the saved session: a free change waiting on it is let go.
        if (saved) await releaseLogin(loginKey(airline, saved.username ?? ""));
        const open = async (state?: SavedState) => (await browser()).newContext({ ...(state ? { storageState: state } : {}), viewport: { width: 1400, height: 1000 } });
        let context: BrowserContext = await open(saved?.state);
        try {
          let byCabin: { cabin: Cabin; flights: AirPeaceFlight[] }[];
          try {
            if (!saved) throw new StaffSignInNeeded("no-session");
            byCabin = await searchCabins(await context.newPage(), airline, query, cabins);
          } catch (err) {
            // The session ran out (or there is none): sign in with a saved login.
            if (!(err instanceof StaffSignInNeeded) || err.reason === "security-check") throw err;
            const login = await loginFor(airline);
            if (!login) throw err;
            const { page, username } = await signInWithAny(airline, login, freeLogins, async (next, options) => {
              console.log(`[${tag}] signing in with a saved login (${err.reason})`);
              await context.close().catch(() => {}); // each login starts clean
              context = await open();
              return craneSignIn(context, airline, next, options);
            });
            byCabin = await searchCabins(page, airline, query, cabins);
            await storeSignIn(await context.storageState(), airline, username);
            lastRefresh.set(airline, Date.now());
          }
          if (Date.now() - (lastRefresh.get(airline) ?? 0) > REFRESH_MS) {
            lastRefresh.set(airline, Date.now());
            await refreshSignIn(await context.storageState(), airline).catch((e) => console.warn(`[${tag}] couldn't keep the sign-in: ${e}`));
          }
          return { query, options: toFlightOptions(byCabin, query.date, finalFare, CRANE_PORTALS[airline].name, airline), searchedAt: new Date().toISOString() };
        } finally {
          await context.close().catch(() => {});
        }
      }),
    // A booking's search (a return's two ways run at once) waits its turn longer than a quote would.
    query.purpose === "booking" || query.purpose === "watch" ? BOOKING_SEARCH_WAIT_MS : PORTAL_QUOTE_WAIT_MS,
    airline
  );
  if (query.purpose !== "portal") return search();
  await laneFree(airline, PORTAL_QUOTE_WAIT_MS);
  return withPortalQuote(search);
}

const PORTAL_QUOTE_WAIT_MS = 10_000;

// ---- A quote on a login nobody is using (TDIS, 2026-12-23) ----

/** A saved login for a quote. off: its owner signed out, so any session left open on it may be ended. */
export type FreeLogin = CraneLogin & { off: boolean };
export type FreeLoginSource = (airline: CraneAirline) => Promise<FreeLogin[]>;

class LoginTaken extends Error {
  constructor() {
    super("The login was needed for a booking");
    this.name = "LoginTaken";
  }
}

const MAX_LOGIN_TRIES = 3;

/**
 * The quote on the first login that works, in the order given; one that is in
 * use, taken by a booking or refused is followed by the next. None left:
 * `otherwise` (the bot's own session, in turn with the bookings).
 */
export async function onFreeLogin<T>(airline: CraneAirline, logins: FreeLogin[], run: (login: FreeLogin) => Promise<T>, otherwise: () => Promise<T>): Promise<T> {
  const tag = `${CRANE_PORTALS[airline].configModule}-agent`;
  let tries = 0;
  for (const login of logins) {
    if (tries >= MAX_LOGIN_TRIES) break;
    if (isLoginBusy(airline, login.username)) continue;
    tries++;
    try {
      return await run(login);
    } catch (err) {
      const next = err instanceof LoginInUse || err instanceof LoginTaken || (err instanceof StaffSignInNeeded && err.reason !== "security-check");
      if (!next) throw err;
      console.log(`[${tag}] quote: ${login.off ? "a signed-out person's" : "a free"} login couldn't be used (${(err as Error).name}), trying the next`);
    }
  }
  return otherwise();
}

type SavedState = Awaited<ReturnType<BrowserContext["storageState"]>>;
const QUOTE_SESSION_MS = 10 * 60_000;
const quoteSessions = new Map<string, { state: SavedState; at: number }>(); // a login's last quote sign-in, used again for 10 minutes

function searchOnLogin(airline: CraneAirline, query: FlightSearchQuery, cabins: Cabin[], finalFare: (fare: number) => number, login: FreeLogin): Promise<FlightSearchResult> {
  const tag = `${CRANE_PORTALS[airline].configModule}-agent`;
  const key = loginKey(airline, login.username);
  return withPortalQuote(() =>
    withBrowserSlot(`${tag} quote ${query.origin}-${query.destination} ${query.date}`, async () => {
      if (isLoginBusy(airline, login.username)) throw new LoginTaken(); // while this waited for a place
      return whileBusy(airline, login.username, async () => {
        const contexts: BrowserContext[] = [];
        const closeAll = async () => void (await Promise.all(contexts.map((c) => c.close().catch(() => {}))));
        const borrower: Borrower = { close: closeAll, taken: false };
        const open = async (state?: SavedState) => {
          const context = await (await browser()).newContext({ ...(state ? { storageState: state } : {}), viewport: { width: 1400, height: 1000 } });
          contexts.push(context);
          if (borrower.taken) await closeAll();
          return context;
        };
        try {
          return await whileBorrowed(key, borrower, async () => {
            let byCabin: { cabin: Cabin; flights: AirPeaceFlight[] }[] | null = null;
            const last = quoteSessions.get(key);
            quoteSessions.delete(key);
            let context: BrowserContext | null = null;
            if (last && Date.now() - last.at < QUOTE_SESSION_MS) {
              context = await open(last.state);
              byCabin = await searchCabins(await context.newPage(), airline, query, cabins).catch((err) => {
                if (err instanceof StaffSignInNeeded && err.reason !== "security-check") return null; // signed out since
                throw err;
              });
            }
            if (!byCabin) {
              console.log(`[${tag}] quote: signing in with ${login.off ? "a signed-out person's" : "a free"} login`);
              context = await open();
              const page = await craneSignIn(context, airline, login, { leaveOthers: !login.off, borrower });
              byCabin = await searchCabins(page, airline, query, cabins);
            }
            quoteSessions.set(key, { state: await context!.storageState(), at: Date.now() });
            return { query, options: toFlightOptions(byCabin, query.date, finalFare, CRANE_PORTALS[airline].name, airline), searchedAt: new Date().toISOString() };
          });
        } catch (err) {
          throw borrower.taken ? new LoginTaken() : err;
        } finally {
          await closeAll();
        }
      });
    })
  );
}

// ---- A booking's search when a login doesn't work (TDIS, 2026-12-29) ----

const NEXT_LOGIN_WAIT_MS = 25_000; // a working login is in within 10 seconds
const LAST_LOGIN_WAIT_MS = 45_000;

/**
 * Signs in with `first`, and with up to two free logins after it when the
 * portal gives no answer or refuses the password. Only one login was tried:
 * when Air Peace left it hanging, every booking failed while others worked.
 * One that got no answer lately goes last. Someone at work isn't signed out
 * for this (leaveOthers), nor a login in use by a booking.
 */
export async function signInWithAny<P>(
  airline: CraneAirline,
  first: CraneLogin,
  freeLogins: FreeLoginSource | undefined,
  signIn: (login: CraneLogin, options: { waitMs?: number; leaveOthers?: boolean }) => Promise<P>
): Promise<{ page: P; username: string }> {
  const tag = `${CRANE_PORTALS[airline].configModule}-agent`;
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const free = freeLogins ? await freeLogins(airline).catch(() => []) : [];
  const others = free.filter((l) => !same(l.username, first.username) && !isLoginBusy(airline, l.username)).map((l) => ({ login: l as CraneLogin, leaveOthers: !l.off }));
  const all = [{ login: first, leaveOthers: false }, ...others];
  const late = (l: CraneLogin) => Number(recentlyUnanswered(airline, l.username));
  const line = all.sort((a, b) => late(a.login) - late(b.login)).slice(0, MAX_LOGIN_TRIES);
  let problem: unknown;
  for (const [i, { login, leaveOthers }] of line.entries()) {
    const last = i === line.length - 1;
    try {
      return { page: await signIn(login, { ...(line.length > 1 ? { waitMs: last ? LAST_LOGIN_WAIT_MS : NEXT_LOGIN_WAIT_MS } : {}), leaveOthers }), username: login.username };
    } catch (err) {
      const inUse = err instanceof LoginInUse;
      if (!inUse && !(err instanceof StaffSignInNeeded && err.reason !== "security-check")) throw err;
      if (!inUse || !problem) problem = err;
      if (!last) console.log(`[${tag}] a login couldn't be used (${(err as Error).name}), trying the next`);
    }
  }
  throw problem;
}

const BOOKING_SEARCH_WAIT_MS = 100_000;

type Portal = (airline: CraneAirline, query: FlightSearchQuery, cabins: Cabin[], finalFare: (fare: number) => number, loginFor: LoginSource, freeLogins?: FreeLoginSource) => Promise<FlightSearchResult>;

export const ALERT_RETRY_MS = 15 * 60_000;
export const UNANSWERED_RETRY_MS = 3 * 60_000; // the site didn't answer: it may the next minute
const lastAlertTry = new Map<CraneAirline, number>();

/**
 * Whether a sign-in alert still keeps the portal shut. A security check
 * does, and so does any alert under 15 minutes old (counted from when it was
 * raised, or from the last retry). An older one is tried again: on Arik
 * (TDIS, 2026-12-23) a slow site raised "didn't accept the saved login" at
 * 13:05, and with the portal shut nothing could clear it, so every booking
 * went to FlyBro, which couldn't read Arik's prices, all afternoon.
 */
export function alertStillBlocks(alert: SignInAlert, now: number, lastTry?: number): boolean {
  if (/security check/i.test(alert.reason)) return true;
  const since = Date.parse(alert.since);
  if (Number.isNaN(since)) return true;
  return now - Math.max(since, lastTry ?? 0) < (/didn't answer the sign-in/i.test(alert.reason) ? UNANSWERED_RETRY_MS : ALERT_RETRY_MS);
}

// "none)": the airport list itself didn't load, so that's no answer.
const noFlight = (why: string) => /doesn'?t (fly|offer)/i.test(why) && !/: none\)/i.test(why);

/** The airline's agent portal first; FlyBro when the portal can't be used or finds nothing. */
export function craneAgentFirst(
  airline: CraneAirline,
  fallback: (query: FlightSearchQuery) => Promise<FlightSearchResult>,
  finalFare: (portalFare: number, query: FlightSearchQuery) => number,
  loginFor: LoginSource = async () => null,
  portal: Portal = searchPortal,
  freeLogins?: FreeLoginSource // for "portal", and for a booking when the usual login doesn't work
): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  const tag = `${CRANE_PORTALS[airline].configModule}-agent`;
  return async (query) => {
    // Quotes (Q) come from FlyBro: the portals are signed in to only for a
    // booking in progress (TDIS, 2026-12-22), or when FlyBro has no price
    // for that airline ("portal", 2026-12-23).
    if (!query.purpose) return fallback(query);
    // MB (watch): only the portal's own seats count. FlyBro can't see seats,
    // so when the portal can't be read the check fails and is tried again
    // later, rather than "a seat opened" from a guess (TDIS, 2026-12-22).
    // "portal" is the same: the portal's fares or a plain failure, never FlyBro's.
    const watch = query.purpose === "watch" || query.purpose === "portal";
    const cabins = portalCabins(query);
    if (!cabins) {
      if (watch) throw new Error(`${CRANE_PORTALS[airline].name}'s portal can't search this cabin`);
      return fallback(query);
    }
    // Stopped until someone signs in or saves a new login, or, for an alert
    // with no refusal or security check, until it is 15 minutes old (see
    // alertStillBlocks). A refused login is never retried on its own.
    const alert = await signInAlert(airline).catch(() => null);
    if (alert && alertStillBlocks(alert, Date.now(), lastAlertTry.get(airline))) {
      if (watch) throw new Error(`${CRANE_PORTALS[airline].name} needs a sign-in: ${alert.reason}`);
      return fallback(query);
    }
    if (alert) {
      lastAlertTry.set(airline, Date.now());
      console.log(`[${tag}] trying the portal again despite the sign-in alert from ${alert.since} (${alert.reason})`);
    }
    const started = Date.now();
    let portalProblem: string | null = null; // why the portal couldn't be searched
    let portalEmpty = false; // read, and it has no flight
    try {
      const fare = (f: number) => finalFare(f, query);
      const inLine = () => portal(airline, query, cabins, fare, loginFor, freeLogins);
      const result = query.purpose === "portal" && freeLogins
        ? await onFreeLogin(airline, await freeLogins(airline), (login) => searchOnLogin(airline, query, cabins, fare, login), inLine)
        : await inLine();
      if (alert) {
        // The portal answered: the alert was wrong (or is out of date).
        await clearSignInAlert(airline).catch((e) => console.warn(`[${tag}] couldn't clear the alert: ${e}`));
        lastAlertTry.delete(airline);
      }
      if (result.options.length > 0) {
        console.log(`[${tag}] ${query.origin}-${query.destination} ${query.date} ${cabins.join("+")}: ${result.options.length} flight(s) in ${Date.now() - started}ms`);
        return result;
      }
      if (watch) return result; // no flights listed: nothing open
      portalEmpty = true;
      console.log(`[${tag}] ${query.origin}-${query.destination} ${query.date}: no flights on the portal, asking FlyBro`);
    } catch (err) {
      if (err instanceof StaffSignInNeeded && err.reason === "no-session") {
        // No session and no saved login: nothing to tell the control room.
      } else if (err instanceof StaffSignInNeeded) {
        portalProblem = err.message;
        console.warn(`[${tag}] sign-in needed: ${err.message}`);
        // A refused password is that one login's (its own alert): the airline stays open to other logins.
        if (err.name !== "PasswordRefused") await raiseSignInAlert(err.message, airline).catch((e) => console.warn(`[${tag}] couldn't save the alert: ${e}`));
      } else {
        portalProblem = err instanceof Error ? err.message : String(err);
        console.warn(`[${tag}] ${query.origin}-${query.destination} ${query.date} failed after ${Date.now() - started}ms, using FlyBro: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (watch) throw new Error(portalProblem ?? `${CRANE_PORTALS[airline].name}'s portal couldn't be searched`);
    // The portal and FlyBro both say there is no flight: that is the answer,
    // not a failed search (TDIS, 2026-12-30: Ibom UYO-ABV).
    const nothing: FlightSearchResult = { query, options: [], searchedAt: new Date().toISOString() };
    if (!portalProblem) {
      return fallback(query).catch((err) => {
        if (portalEmpty && noFlight(err instanceof Error ? err.message : String(err))) return nothing;
        throw err;
      });
    }
    // FlyBro is only the backup here, and has wrongly said "doesn't fly"
    // before: if it fails or finds nothing too, staff hear the portal's reason
    // first, not a "no flights" (TDIS, 2026-12-21).
    let backup: FlightSearchResult;
    try {
      backup = await fallback(query);
    } catch (err) {
      if (noFlight(portalProblem) && noFlight(err instanceof Error ? err.message : String(err))) return nothing;
      throw new Error(`${portalProblem} FlyBro, the backup, also failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (backup.options.length === 0 && noFlight(portalProblem)) return nothing;
    if (backup.options.length === 0) throw new Error(`${portalProblem} FlyBro, the backup, found no flights.`);
    return backup;
  };
}

/** Air Peace (kept for the tests and callers written before the other airlines). */
export function airPeaceAgentFirst(
  fallback: (query: FlightSearchQuery) => Promise<FlightSearchResult>,
  finalFare: (portalFare: number) => number,
  portal?: (query: FlightSearchQuery, cabins: Cabin[], finalFare: (fare: number) => number) => Promise<FlightSearchResult>,
  loginFor?: LoginSource
): (query: FlightSearchQuery) => Promise<FlightSearchResult> {
  return craneAgentFirst("AIRPEACE", fallback, finalFare, loginFor, portal ? (_a, q, c, f) => portal(q, c, f) : undefined);
}
