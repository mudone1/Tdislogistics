// The TDIS quote search: which airlines to search for a route, and how each
// one is searched through the connector service (timeouts, the search-only
// retry, FlyBro airlines, cabin filtering). Moved here unchanged from
// ai/ConversationOrchestrator.ts so the WhatsApp bot and the public flight
// search page (/flights) run the very same search code.
import { ALL_AIRLINES, AIRLINE_NAME_MATCHERS } from "../core/airlines";
import { flyBroAirlinesForRoute, FLYBRO_AIRLINES, LINK_CHECK_AIRLINES, SIGN_IN_AIRLINES } from "./directBookingLinks";
import { filterResultByCabins, filterResultByCabinsWithFallback, type CabinBucket } from "../formatting/formatFlightResults";
import type { FlightOption, FlightSearchResult, SearchPurpose } from "../core/types";
import { isRegional, NIGERIAN_DOMESTIC_AIRPORT_CODES } from "../core/nigerianAirports";
import { airlineChoice, offerMatchesAny } from "@/flights/lib/airlines";
import { airlinesForDomesticRoute, noteRouteSeen } from "../routes/domesticRoutes";

const BASE_URL = process.env.CONNECTOR_SERVICE_URL;
const API_KEY = process.env.CONNECTOR_SERVICE_API_KEY;

// If the user named a specific airline, narrow to just that one instead of
// querying every implemented carrier. Unrecognized names fall back to
// searching every carrier rather than silently dropping the request.
// Nigerian domestic airport codes the existing 5 connectors actually fly —
// used only to decide whether TravelAtal (international content) should be
// added to an unnamed-airline search. Deliberately NOT exhaustive of every
// Nigerian airport in existence; false positives here just mean TravelAtal
// gets skipped for an obscure domestic route (no harm — the 5 domestic
// connectors still run), and false negatives just mean TravelAtal runs an
// extra search that returns nothing for a route it doesn't cover.
// Low-stakes either way.
export { NIGERIAN_DOMESTIC_AIRPORT_CODES };

export function looksInternational(origin: string | null, destination: string | null): boolean {
  const isDomestic = (code: string | null) =>
    !!code && NIGERIAN_DOMESTIC_AIRPORT_CODES.has(code.toUpperCase());
  // International if either end isn't a recognized Nigerian airport —
  // covers both "flying out of Nigeria" and "flying into Nigeria from
  // abroad" cases.
  return !isDomestic(origin) || !isDomestic(destination);
}

// Round-trip and one-way both search the same full set now — searches run
// fully concurrently (see searchAllAirlines below), so even a round-trip's
// 8 simultaneous Playwright runs (4 airlines x 2 legs) complete in ~25-31s,
// well under the 60s timeout that made this a real concern before.
export function airlinesToQuery(
  preference: string | null,
  origin: string | null = null,
  destination: string | null = null,
  searchEverything = false
): readonly string[] {
  // Search-only bot: every quote searches every airline, even when the
  // message names one.
  // International: also Air Peace where it flies, its fares found as on
  // domestic routes; the international search leaves Air Peace out.
  // Regional (Accra...): every Nigerian airline that flies it (Ibom too).
  const airPeace = (): readonly string[] =>
    origin && destination ? flyBroAirlinesForRoute(origin, destination).filter((a) => a === "AIRPEACE" || isRegional(origin, destination)) : [];
  // Domestic: also Air Peace / Aero / Arik / Ibom (via FlyBro) where they fly the route.
  // Domestic: only the airlines the route intelligence says are worth
  // searching (routes/domesticRoutes.ts) — never a guess about seats.
  const everyAirline = (): readonly string[] => {
    if (looksInternational(origin, destination)) return [...ALL_AIRLINES, ...airPeace(), "GOOGLEFLIGHTS"];
    const candidates = [...ALL_AIRLINES, ...(origin && destination ? flyBroAirlinesForRoute(origin, destination) : []), ...LINK_CHECK_AIRLINES];
    return origin && destination ? airlinesForDomesticRoute(candidates, origin, destination) : candidates;
  };
  if (searchEverything) {
    return everyAirline();
  }
  if (!preference) {
    return everyAirline();
  }
  const p = preference.toLowerCase();
  for (const [name, key] of Object.entries(AIRLINE_NAME_MATCHERS)) {
    if (p.includes(name)) return [key];
  }
  return looksInternational(origin, destination) ? [...ALL_AIRLINES, ...airPeace(), "GOOGLEFLIGHTS"] : ALL_AIRLINES;
}

/**
 * The airlines a WhatsApp quote reads on their own sites, signed in: on a
 * domestic route when FlyBro has no price; on a regional one (Accra...) before
 * anything else (TDIS, 2026-12-26). None on the other routes abroad.
 */
export function signInAirlinesFor(origin: string, destination: string): readonly string[] {
  if (!looksInternational(origin, destination)) return SIGN_IN_AIRLINES;
  return isRegional(origin, destination) ? FLYBRO_AIRLINES : [];
}

/**
 * On a regional route, the international search's own price for a Nigerian
 * airline we asked directly is left out: it sold Ibom's Accra-Lagos at
 * 385,648 with seats from 325,200 on Ibom's site (TDIS, 2026-12-26).
 */
export function withoutAskedAirlines<T extends FlightSearchResult>(result: T, asked: readonly string[]): T {
  const own = asked.filter((a) => a !== "GOOGLEFLIGHTS");
  return { ...result, options: result.options.filter((o) => !offerMatchesAny({ airline: o.airline, airlineKey: "" }, own)) };
}

export interface FailedAirline {
  airline: string;
  error: string;
}

// Queries every requested airline CONCURRENTLY (Promise.allSettled — never
// rejects, so one slow/broken carrier can't take the others down with it)
// and merges their flight options into one result. Verified against the
// real deployed connector-service: 4-way and even 8-way concurrent
// Playwright searches both completed reliably in ~20-31s total, vs.
// sequential summing past the 60s Vercel function timeout — that timeout
// (not a code exception) was the actual cause of "Something went wrong"
// on unscoped searches like "Kano to Lagos tomorrow".
//
// extra.airlineHint: the customer's words, so the international search keeps
// an airline they named. extra.onAirline (optional, used by the public /flights page to show each airline
// as soon as it answers): called once per airline with its final result,
// cabin-filtered the same way as the merged result. It changes nothing about
// the search itself; without it this function behaves exactly as before.
export type AirlineSearchResult = FlightSearchResult & { error?: string };

export async function searchAllAirlines(
  airlines: readonly string[],
  origin: string,
  destination: string,
  date: string,
  retryFailures = false,
  cabins: CabinBucket[] = ["Economy"],
  extra: {
    airlineHint?: string;
    onAirline?: (airline: string, result: AirlineSearchResult) => void;
    // Epoch ms by which every airline must have answered (the caller's own
    // time limit, less room to build the reply). With it, each airline waits
    // its own AIRLINE_TIMEOUT_MS, capped by the time left; without it, the
    // fixed waits below apply as before.
    deadlineAt?: number;
    // The WhatsApp quote: Air Peace, Aero, Arik, Ibom or Overland without a FlyBro price is
    // read on its own site, signed in, instead of being sent as a link
    // (needs deadlineAt; domestic routes).
    signIn?: boolean;
  } = {}
): Promise<FlightSearchResult & { failedAirlines: FailedAirline[] }> {
  const startedAt = Date.now();
  const { deadlineAt } = extra;
  const waitFor = (airline: string, fallbackMs: number) =>
    deadlineAt ? Math.max(5000, Math.min(AIRLINE_TIMEOUT_MS[airline] ?? fallbackMs, deadlineAt - Date.now())) : fallbackMs;
  const { onAirline } = extra;
  const reported = new Set<number>();
  const report = (i: number, outcome: PromiseSettledResult<AirlineSearchResult | null>) => {
    if (!onAirline || reported.has(i)) return;
    reported.add(i);
    const result: AirlineSearchResult =
      outcome.status === "rejected" || !outcome.value
        ? { query: { origin, destination, date }, options: [], searchedAt: new Date().toISOString(), error: outcome.status === "rejected" ? String(outcome.reason) : "no result" }
        : outcome.value.error
          ? outcome.value
          : filterResultByCabins(outcome.value, cabins);
    try {
      onAirline(airlines[i], result);
    } catch (err) {
      console.error("[travel-assistant] onAirline callback threw:", err);
    }
  };
  const isFinalFirstTry = (r: AirlineSearchResult) => !r.error || !retryFailures || /doesn'?t fly|no flight scheduled/i.test(r.error);
  // FlyBro airlines (Air Peace, Aero, Arik, Ibom) can take up to ~35s on a
  // cold search, so they run on their own alongside the rest: no retry, and
  // they don't hold up the retry check below.
  const isFlyBro = (a: string) => ([...FLYBRO_AIRLINES, ...LINK_CHECK_AIRLINES] as readonly string[]).includes(a);
  const signInFor = (a: string) => !!extra.signIn && !!deadlineAt && signInAirlinesFor(origin, destination).includes(a);
  const regional = isRegional(origin, destination);
  const flyBroSearch = (airline: string) => {
    // Regional: the airline's own site first; FlyBro only when it gives no price or is slow.
    if (regional && signInFor(airline)) {
      return fareOrSignIn(
        airline,
        callSearch(airline, origin, destination, date, Math.max(5000, deadlineAt! - Date.now()), portalSiteCabins(cabins), undefined, "portal"),
        () => callSearch(airline, origin, destination, date, Math.max(5000, Math.min(AIRLINE_TIMEOUT_MS[airline] ?? FLYBRO_TIMEOUT_MS, deadlineAt! - Date.now())), cabins),
        OWN_SITE_FIRST_MS,
        ["its own site", "asking FlyBro"]
      );
    }
    const flyBro = callSearch(airline, origin, destination, date, waitFor(airline, FLYBRO_TIMEOUT_MS), cabins, extra.airlineHint);
    if (!signInFor(airline)) return flyBro;
    return fareOrSignIn(airline, flyBro, () =>
      callSearch(airline, origin, destination, date, Math.max(5000, deadlineAt! - Date.now()), portalSiteCabins(cabins), undefined, "portal")
    );
  };
  const flyBroSettled = Promise.allSettled(
    airlines.map((airline, i) =>
      isFlyBro(airline)
        ? flyBroSearch(airline).then((r) => {
            report(i, { status: "fulfilled", value: r });
            return r;
          })
        : Promise.resolve(null)
    )
  );
  const settled = await Promise.allSettled(
    airlines.map((airline, i) =>
      isFlyBro(airline)
        ? Promise.resolve(null as unknown as FlightSearchResult & { error?: string })
        : callSearch(airline, origin, destination, date, waitFor(airline, retryFailures ? SEARCH_ONLY_AIRLINE_TIMEOUT_MS : PER_AIRLINE_SEARCH_TIMEOUT_MS), cabins, extra.airlineHint).then((answer) => {
            const r = regional && airline === "GOOGLEFLIGHTS" ? withoutAskedAirlines(answer, airlines) : answer;
            if (isFinalFirstTry(r)) report(i, { status: "fulfilled", value: r });
            return r;
          })
    )
  );

  // Search-only bot: an airline that failed for any reason other than "it
  // doesn't fly this route" gets one more try, while there's still time
  // under Vercel's 60s limit (first round + one 25s attempt).
  // With a deadline: retry only while at least RETRY_MIN_LEFT_MS is left.
  const canRetry = deadlineAt ? deadlineAt - Date.now() >= RETRY_MIN_LEFT_MS : Date.now() - startedAt < RETRY_WINDOW_MS;
  if (retryFailures && canRetry) {
    const retryIdx = settled
      .map((outcome, i) => {
        if (isFlyBro(airlines[i])) return -1;
        const error =
          outcome.status === "rejected" ? String(outcome.reason) : outcome.value?.error ?? null;
        return error && !/doesn'?t fly|no flight scheduled/i.test(error) ? i : -1;
      })
      .filter((i) => i >= 0);
    if (retryIdx.length > 0) {
      console.warn(`[travel-assistant] retrying ${retryIdx.map((i) => airlines[i]).join(", ")} for ${origin}-${destination} ${date}`);
      // With a deadline the second try gets the airline's full time again: it joins
      // the first search if that is still running, and 25s once gave up 21s
      // before four airlines' fares arrived (TDIS, 2026-12-24).
      const retried = await Promise.allSettled(
        retryIdx.map((i) => callSearch(airlines[i], origin, destination, date, waitFor(airlines[i], PER_AIRLINE_SEARCH_TIMEOUT_MS), cabins, extra.airlineHint))
      );
      retryIdx.forEach((i, n) => {
        const again = retried[n]!;
        settled[i] = regional && airlines[i] === "GOOGLEFLIGHTS" && again.status === "fulfilled" ? { ...again, value: withoutAskedAirlines(again.value, airlines) } : again;
      });
    }
  }

  settled.forEach((outcome, i) => {
    if (!isFlyBro(airlines[i])) report(i, outcome);
  });

  (await flyBroSettled).forEach((outcome, i) => {
    if (isFlyBro(airlines[i])) settled[i] = outcome as (typeof settled)[number];
  });
  settled.forEach((outcome, i) => report(i, outcome));

  const options: FlightOption[] = [];
  const failedAirlines: FailedAirline[] = [];

  settled.forEach((outcome, i) => {
    const airline = airlines[i];
    if (outcome.status === "rejected") {
      const error = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      console.error(`[travel-assistant] ${airline} search threw:`, outcome.reason);
      failedAirlines.push({ airline, error });
      return;
    }
    if (outcome.value.error) {
      console.error(`[travel-assistant] ${airline} search failed:`, outcome.value.error);
      failedAirlines.push({ airline, error: outcome.value.error });
      return;
    }
    options.push(...outcome.value.options);
    // Live fares on a domestic route the route file doesn't list as active:
    // recorded for review.
    if (outcome.value.options.length > 0 && !looksInternational(origin, destination)) noteRouteSeen(airline, origin, destination);
  });

  // Quotes show only the requested cabins (Economy unless asked); an airline
  // with none of them shows its other cabins under "No economy".
  return filterResultByCabinsWithFallback(
    { query: { origin, destination, date }, options, searchedAt: new Date().toISOString(), failedAirlines },
    cabins
  );
}

// Booking-time disambiguation is more failure-sensitive than a general
// flight search — confirmed live that a single flaky attempt here doesn't
// just miss a result, it can let a multi-flight booking automation run
// blind and fail confusingly deep inside Playwright (see
// resolveLegFlightChoice's search-error handling). One retry after a short
// delay costs a couple of seconds but closes most of that gap for a
// transient portal hiccup — used only at the two booking-disambiguation
// call sites, not the general multi-airline search path.
export async function callSearchWithRetry(
  airline: string,
  origin: string,
  destination: string,
  date: string
): Promise<FlightSearchResult & { error?: string }> {
  const first = await callSearch(airline, origin, destination, date);
  if (!first.error) return first;
  console.warn(`[travel-assistant] ${airline} disambiguation search failed once, retrying: ${first.error}`);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return callSearch(airline, origin, destination, date);
}

// One airline's search having no ceiling of its own meant a single
// hung/slow carrier (a genuinely flaky external portal, confirmed live
// more than once) could drag the ENTIRE search past Vercel's 60s function
// limit — searchAllAirlines already isolates a failed airline gracefully
// via Promise.allSettled, but only if that airline actually settles.
// 25s leaves real headroom under the 60s ceiling even for the round-trip
// path (2 legs x up to 4 airlines, all concurrent) — a carrier this slow
// wasn't going to return usably fast anyway, so failing it fast and
// letting the others (and the whole quote) still come back is strictly
// better than one slow carrier taking the whole reply down with it.
export const PER_AIRLINE_SEARCH_TIMEOUT_MS = 25000;
// A failed airline is retried only if the first round finished within this
// time, so first round + one retry (25s) stays under the 60s limit.
export const RETRY_WINDOW_MS = 20000;
// Search-only bot: airlines get longer, so a slow-but-working site (e.g.
// the first search after the connector restarts took 36s) still makes the
// quote. LLM step (~5s) + 38s stays under the 60s limit.
export const SEARCH_ONLY_AIRLINE_TIMEOUT_MS = 38000;
// How long each airline may take when the caller gives a deadline (the
// WhatsApp bot: each direction of a round trip is its own request, so each
// gets ~170s). Slow sites get the most: Air Peace / Ibom / Aero / Arik come from
// FlyBro, which needed up to ~110s on a cold route (timed 2026-12-14), and
// the VARS sites (Enugu, United, XeJet, Rano) drive a real browser. An
// airline that still hasn't answered is reported as failed; the others'
// fares are quoted regardless.
// Since 2026-12-15 the WhatsApp quote has 85s in all (TDIS: about a minute
// and a half), so the FlyBro airlines get up to 80s. 140s since 2026-12-23:
// the rest is for reading an airline on its own site (signIn).
export const AIRLINE_TIMEOUT_MS: Record<string, number> = {
  AIRPEACE: 80000,
  AERO: 80000,
  IBOM: 80000,
  ARIK: 80000, // FlyBro fares, like Air Peace / Ibom / Aero
  OVERLAND: 20000, // route check only (booking link)
  VALUEJET: 25000, // ValueJet's own API: usually 1-2s
  ENUGU: 45000,
  UNITED: 45000,
  XEJET: 45000,
  RANO: 45000,
  GOOGLEFLIGHTS: 40000,
};
// A failed airline is retried only if this much time is still left.
export const RETRY_MIN_LEFT_MS = 15000;
// FlyBro airlines: the connector waits up to ~42s for FlyBro, then answers.
export const FLYBRO_TIMEOUT_MS = 44000;

// ---- A price from the airline's own site instead of a link (TDIS, 2026-12-23) ----

// FlyBro usually answers within this; after it the sign-in starts too, and
// whichever has the price first is used.
export const SIGN_IN_AFTER_MS = 30_000;
// Regional: how long the airline's own site has before FlyBro is asked too.
const OWN_SITE_FIRST_MS = 45_000;

/** The airline said it has no flight (or doesn't sell the route): an answer, not a failure. */
export const saysNoFlight = (error: string) => /doesn'?t fly|no flight scheduled/i.test(error);

/** The agent portals have Economy and Business only: premium looks in business there. */
const portalSiteCabins = (cabins: CabinBucket[]): CabinBucket[] =>
  cabins.includes("Premium Eco") && !cabins.includes("Business") ? [...cabins, "Business"] : cabins;

/** FlyBro's answer, or the airline's own site when FlyBro has no price or is slow. */
export async function fareOrSignIn(
  airline: string,
  flyBro: Promise<AirlineSearchResult>,
  signIn: () => Promise<AirlineSearchResult>,
  afterMs = SIGN_IN_AFTER_MS,
  [source, next] = ["FlyBro", "signing in to its own site"]
): Promise<AirlineSearchResult> {
  const answers = (r: AirlineSearchResult) => (r.error ? saysNoFlight(r.error) : r.options.length > 0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([flyBro, new Promise<null>((r) => (timer = setTimeout(() => r(null), afterMs)))]);
  clearTimeout(timer);
  if (first && answers(first)) return first;
  console.log(`[travel-assistant] ${airline}: ${first ? `no price from ${source} (${first.error ?? "no flights"})` : `${source} is slow`}, ${next}`);
  const own = signIn().then((r): AirlineSearchResult => {
    const { origin, destination, date } = r.query;
    // Read, and there is nothing: said the way FlyBro's "no flight" is.
    if (!r.error && r.options.length === 0) return { ...r, error: `${airline} doesn't fly ${origin} to ${destination} on ${date} (no flight scheduled on its own site)` };
    if (r.error && /doesn'?t offer/i.test(r.error)) return { ...r, error: `${airline} doesn't fly ${origin} to ${destination} (not sold on its own site)` };
    return r;
  });
  if (first) return own;
  const sooner = await Promise.race([flyBro, own]);
  if (answers(sooner)) return sooner;
  const [f, o] = await Promise.all([flyBro, own]);
  return answers(f) ? f : o;
}

export async function callSearch(
  airline: string,
  origin: string,
  destination: string,
  date: string,
  timeoutMs: number = PER_AIRLINE_SEARCH_TIMEOUT_MS,
  cabins?: CabinBucket[],
  airlineHint?: string,
  purpose?: SearchPurpose
): Promise<FlightSearchResult & { error?: string }> {
  const startedAt = Date.now();
  try {
    const res = await fetch(`${BASE_URL}/internal/travel-assistant/search`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-api-key": API_KEY! },
      body: JSON.stringify({ origin, destination, date, airline, cabins, airlineHint: airline === "GOOGLEFLIGHTS" ? airlineHint : undefined, ...(purpose ? { purpose } : {}) }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    let data: (FlightSearchResult & { error?: string; stage?: string }) | null = null;
    try {
      data = await res.json();
    } catch {
      // Non-JSON body — e.g. a platform-level error page (timeout,
      // gateway error) rather than a structured response from our own code.
      return {
        query: { origin, destination, date },
        options: [],
        searchedAt: new Date().toISOString(),
        error: `HTTP ${res.status}: non-JSON response (likely upstream timeout/gateway error)`,
      };
    }

    if (!res.ok && data && !data.error) return { ...data, error: `HTTP ${res.status}` };
    return data as FlightSearchResult & { error?: string };
  } catch (err) {
    // fetch() itself threw — network failure, DNS, connector-service down,
    // or (AbortError, name-checked so the message is actually informative
    // instead of a generic "This operation was aborted") the per-airline
    // timeout above firing on a genuinely hung/slow carrier.
    const durationMs = Date.now() - startedAt;
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    const message = isTimeout
      ? `timed out after ${timeoutMs / 1000}s`
      : err instanceof Error
        ? err.message
        : String(err);
    console.error(`[travel-assistant] ${airline} fetch failed after ${durationMs}ms:`, err);
    return {
      query: { origin, destination, date },
      options: [],
      searchedAt: new Date().toISOString(),
      error: message,
    };
  }
}

// ---------------------------------------------------------------------------
// Airlines the customer named ("Air Peace Lagos to Abuja 15 Dec"): search and
// show only those. `chosen` are airline ids from airlinesNamedIn
// (src/flights/lib/airlines.ts), the same list the /flight page uses.
// ---------------------------------------------------------------------------

/**
 * Which of the route's airlines to search for the chosen ones. Nigerian
 * airlines are searched directly; on international routes the international
 * search covers every chosen airline (its fares are filtered by name after).
 * Empty when none of the chosen airlines can be searched on this route.
 */
export function airlinesForChosen(chosen: readonly string[], routeAirlines: readonly string[]): string[] {
  if (chosen.length === 0) return [...routeAirlines];
  const keys = new Set(chosen.map((id) => airlineChoice(id)?.key).filter((k): k is string => !!k));
  return routeAirlines.filter((k) => keys.has(k) || k === "GOOGLEFLIGHTS");
}

/** Only the fares of the chosen airlines (all fares when none chosen). */
export function keepChosenAirlines<T extends FlightSearchResult>(result: T, chosen: readonly string[]): T {
  if (chosen.length === 0) return result;
  return { ...result, options: result.options.filter((o) => offerMatchesAny({ airline: o.airline, airlineKey: "" }, [...chosen])) };
}

/** The chosen airlines with no fare in this result. */
export function chosenWithoutFares(result: FlightSearchResult, chosen: readonly string[]): string[] {
  return chosen.filter((id) => !result.options.some((o) => offerMatchesAny({ airline: o.airline, airlineKey: "" }, [id])));
}
