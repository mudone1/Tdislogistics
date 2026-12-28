import { loginKey, releaseLogin } from "../heldChange";
import { readTotalPayable, shownAsPaid, totalMark, type PayNow } from "./payNow";
import { chromium } from "playwright";
import { combinePlans, seatPlan, SeatsShortError, type CabinName } from "../SeatsShortError";
import { airportInList } from "./varsAirport";
import { BookingCancelledError } from "../BookingCancelledError";

// Shared Book-on-Hold automation for airlines running the VARS/Videcom
// booking engine (booking.<airline>.com/.../CustomerPanels/AgentLoginBS.aspx
// -> requirementsBS.aspx -> .../b/FlightCal.aspx). Confirmed identical
// login mechanism (#txtSineCode/#txtPassword/#btnOk) across Enugu Air,
// United Nigeria, Rano Air, and XeJet (see BaseVarsConnector.ts and each
// airline's search wrapper in search/vars-platform/VarsFlightSearch.ts).
// Only Enugu Air has been verified end-to-end through an ACTUAL booking
// (search -> fare select -> passenger details -> payment -> PNR, plus
// independent PNR verification against the public Manage My Booking
// lookup) — United/Rano/XeJet share the login DOM but their booking-flow
// selectors (fare classband names, passenger form field ids, payment
// options) are NOT independently confirmed. Each airline's wrapper module
// documents its own verification status; do not assume "shares the login"
// means "booking works" without a live check per airline.

// Milestone hook — fired synchronously right as each stage of the
// automation begins, so a caller (connector-service's book-hold route) can
// mirror it into BookingJob.stage for the chat pollers to pick up. Kept as
// a plain string union (not importing @prisma/client's BookingStage type)
// so this browser-automation module has no dependency on the Prisma
// client — the values are still exactly the enum's members, checked by
// the one caller that writes them to the DB.
export type BookingStageName =
  | "SEARCHING"
  | "FLIGHT_FOUND"
  | "FILLING_PASSENGER_DETAILS"
  | "REVIEWING_ITINERARY"
  | "CREATING_HOLD";

export type OnBookingStage = (stage: BookingStageName) => void;

export interface VarsAirlineBookingConfig {
  logTag: string;
  loginUrl: string;
  requirementsUrl: string;
  // Public "Manage My Booking" lookup (Surname + Booking Reference, no
  // agent login needed) — the independent ground truth for whether a PNR
  // is real. Confirmed for Enugu Air that a fabricated/invalid reference
  // returns the literal text "Booking not found!" here, while the in-flow
  // agent-session page after submitting a hold can land on what LOOKS like
  // a booking-management screen without an actual booking behind it.
  mmbUrl: string;
  airlineLabel: string;
  // "Business" and "premium" mean the same to the customer on this airline
  // (TDIS, 2026-12-13: Enugu Air, United): whichever the flight has, and the
  // cheaper when it has both (2026-12-20); premium is nearly always cheaper.
  premiumFirst?: boolean;
  // XeJet (TDIS, 2026-12-13): business and first class are separate fares.
  // Business asked: a business fare when the flight has one, first class
  // only when it has no business.
  businessBeforeFirst?: boolean;
  // United USF (TDIS, 2026-12-17): the customer group's hold picture shows
  // no amounts; the price goes to the control room instead.
  hidePrice?: boolean;
}

/** The cabin to book: on a premiumFirst airline, the cheaper of premium and business that has seats. */
export function chooseCabin(
  asked: CabinName,
  premiumFirst: boolean,
  premiumPlans: { kind: string }[],
  businessPlans: { kind: string }[],
  fares?: { premium: number; business: number }
): CabinName {
  if (asked === "ECONOMY" || !premiumFirst) return asked;
  const business = businessPlans.length > 0 && businessPlans.every((p) => p.kind !== "cabin");
  if (premiumPlans.every((p) => p.kind !== "cabin")) return business && fares && fares.business < fares.premium ? "BUSINESS" : "PREMIUM";
  if (business) return "BUSINESS";
  return "PREMIUM"; // neither has room: report premium as short
}

const LOGGED_IN_MARKER = "text=/Logged in as:/i";

// Is this the text of a signed-in VARS agent page? Seen live (Enugu Air,
// 2026-12-21 21:15 UTC): the "Logged in as:" marker wait gave up while the
// page already read "Dashboard · Paystack · Booking · Find Booking ·
// Account · Reports · About · Logged in as: ...", and the booking failed as
// "still on the sign-in page"; the next one three minutes later went
// through. Same on United, 2026-12-23 13:14. So the page text has the final
// word before a sign-in is called
// failed: "Logged in as", or at least three of the agent menu links.
export function signedInFromPageText(text: string): boolean {
  if (/logged\s+in\s+as\s*:/i.test(text)) return true;
  const lines = text.split(/\n|·|\|/).map((l) => l.trim().toLowerCase());
  return ["dashboard", "find booking", "reports", "account"].filter((link) => lines.includes(link)).length >= 3;
}
// "Booking error no itinerary!" (XeJet, AAQZGC, 22 Dec 2026): the PNR
// exists but holds no flight, so it isn't a booking either.
const BOOKING_NOT_FOUND_MARKER = /booking not found|no itinerary/i;

export interface BookOnHoldCredentials {
  username: string;
  password: string;
}

// Confirmed against Enugu Air's real passenger-title <select> options (the
// selectOption({ label }) call below throws if the label doesn't exist on
// that dropdown) — assumed, not yet independently verified, for the other
// VARS airlines sharing this same engine. The caller must resolve any other
// honorific (a supported-title check + gender-based fallback, or merging it
// into the passenger's name) before calling in — see
// ConversationOrchestrator.ts's passenger-title resolution.
export const ENUGU_SUPPORTED_TITLES = ["Mr", "Mrs", "Ms", "Dr", "Miss", "Mstr", "Prof", "Rev"] as const;

export interface BookOnHoldPassenger {
  // A child on a ticket with no adult (see leadChild.ts); an adult when omitted.
  type?: "CHILD";
  dateOfBirth?: string;
  title: string; // one of ENUGU_SUPPORTED_TITLES above
  firstName: string;
  lastName: string;
  mobileNumber: string; // local format, no leading 0 or country code — the +234 prefix is fixed on the form
  email: string;
}

// A passenger beyond the lead one on a multi-passenger PNR. Confirmed live
// (via screen recording) that the portal renders a DIFFERENT form per
// passenger type:
// - ADULT: title/firstName/lastName + their OWN mobile number field (no
//   email — email is collected once, from the lead passenger only). Per
//   explicit product direction, additional adults share the lead
//   passenger's phone number (the same value is typed into their own
//   mobile field, not left blank).
// - CHILD / INFANT: title/firstName/lastName + Date of Birth instead of a
//   mobile number — no phone/email field exists for these types at all.
//   The portal enforces the age band purely via the date-picker's allowed
//   year range (Child: roughly 2-12 years old; Infant: under 2), not a
//   validation message — dateOfBirth must already fall in the right band.
export interface AdditionalBookOnHoldPassenger {
  type?: "ADULT" | "CHILD" | "INFANT"; // defaults to ADULT when omitted
  title: string; // ADULT: one of ENUGU_SUPPORTED_TITLES; CHILD: Mstr/Mr/Miss/Ms; INFANT: usually Mr
  firstName: string;
  lastName: string;
  // Required for CHILD/INFANT, ignored for ADULT. "YYYY-MM-DD".
  dateOfBirth?: string;
}

export interface BookOnHoldRequest {
  origin: string;
  destination: string;
  departureDate: string; // YYYY-MM-DD
  returnDate?: string; // YYYY-MM-DD — omit for one-way
  // Compares these fare classes (by their internal data-classband value) on
  // each leg and picks whichever is cheaper. These names are airline-
  // specific — verified for Enugu Air ("Economy Promo" / "Economy Saver")
  // only. A caller for any other airline must supply names actually
  // confirmed against that airline's real fare page; this module does not
  // guess or fall back to Enugu's names, since picking the wrong classband
  // could silently select a more expensive fare.
  fareClassPreference: [string, string];
  // Future Fare on the Crane airlines (TDIS, 2026-12-22): the one class to book, "Y" or "J".
  fareClass?: string;
  // "PREMIUM" compares every Premium Economy/Premium Economy Flex/
  // Business/Business Flex classband found on the fare page (matched by
  // keyword, not exact name — see selectCheapestFare) and books the
  // cheapest available one, ignoring fareClassPreference entirely. Omit or
  // "ECONOMY" keeps today's default behavior unchanged.
  cabinClass?: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";
  // The return's cabin when it differs from the outbound (TDIS, 2026-12-17).
  returnCabinClass?: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";
  // When a leg's route/date has more than one flight, the caller must
  // resolve that ambiguity (see searchVarsPlatformFlights in
  // VarsFlightSearch.ts to discover the options, and prompt the user)
  // before calling this function — supplying the exact departure time (as
  // shown on the fare page, e.g. "08:45") selects that specific flight's
  // panel instead of defaulting to the first one found. Omit only when
  // that leg's route/date is already known to have exactly one flight.
  // Two separate fields because a round trip's outbound and return legs
  // are independent searches that can each have their own ambiguity.
  preferredDepartureTime?: string;
  preferredReturnTime?: string;
  // A multi-city hold (TDIS, 2026-12-21): two to four journeys on one PNR,
  // searched on the portal's Multi-City page. Each has its own flight time.
  // origin/destination/departureDate are the first journey's.
  legs?: { origin: string; destination: string; date: string; time: string | null }[];
  passenger: BookOnHoldPassenger;
  // Passengers beyond the lead one, same PNR — see
  // AdditionalBookOnHoldPassenger for what's needed per type. Omit for a
  // single-passenger hold (today's default, unchanged). When present, the
  // Adults/Children/Infants counts on the search form are set from this
  // array's type breakdown (lead passenger always counts as one ADULT)
  // before Search runs.
  additionalPassengers?: AdditionalBookOnHoldPassenger[];
  // The booking desk only: it books the rest when SeatsShortError says how many go first (seatsAtSinglePrice).
  splitForPrice?: boolean;
  // "rebook" (TDIS, 2026-12-26): the expired booking to put the flight back on, instead of making a new one (Air Peace, Aero, Ibom, Arik, ValueJet).
  rebookPnr?: string;
  // First name of the staff whose login is used (ValueJet terminal RF line).
  receivedFrom?: string;
  // Bought by invoice at this total instead of held (see payNow.ts). Only from an approved request.
  payNow?: PayNow;
}

export interface BookOnHoldResult {
  pnr: string | null;
  holdExpiresAt: string | null;
  totalPayable: number | null;
  currency: string | null;
  raw: string;
  // PNG of the confirmation page (PNR + passenger visible) — captured on the
  // final page so the chat/job record has visual proof of the hold. Null only
  // if the screenshot call itself fails (best-effort, never blocks the result).
  screenshot: Buffer | null;
}

// Caches authenticated session cookies (Playwright's storageState) per
// airline, keyed by config.logTag, for the lifetime of the connector-service
// process — this is the one part of this system that IS a long-running
// process (unlike the Next.js/Vercel side calling into it), so this is a
// safe place for this pattern. Deliberately does NOT keep a live
// Browser/Context/Page alive across bookings — that risks unbounded memory
// growth, zombie Chromium processes if the service restarts uncleanly, or a
// shared page silently ending up in a broken state no one notices until the
// next booking mysteriously fails. Instead, every booking still gets a
// brand-new, fully disposable browser+context (closed in `finally` exactly
// as before) — the only thing reused is the cookie jar, seeded into that
// fresh context via `storageState`. If the cache is empty, stale by the
// heuristic below, or the live probe finds it's actually expired, this
// degrades to exactly today's behavior: a full fresh login. It only ever
// saves time; it can't make a booking less reliable than before.
const sessionCache = new Map<
  string,
  { storageState: Awaited<ReturnType<import("playwright").BrowserContext["storageState"]>>; savedAt: number }
>();
// A conservative guess, not independently confirmed against the real VARS
// portal's actual session lifetime — used only as a cheap first-pass filter
// to skip an obviously-stale entry without even trying it. The real check
// is always the live LOGGED_IN_MARKER probe below; this number being wrong
// in either direction only costs a little speed, never correctness.
const SESSION_MAX_AGE_MS = 25 * 60 * 1000;

// Drops the saved login for one account, so its next booking logs in from
// scratch instead of reusing this session's cookies.
/** Every saved session of this account, on every airline ("reset" in the control room). */
export function forgetSessionsOf(username: string): number {
  let n = 0;
  for (const key of Array.from(sessionCache.keys())) {
    if (key.endsWith(`:${username}`)) {
      sessionCache.delete(key);
      n++;
    }
  }
  return n;
}

export function forgetSession(logTag: string, username: string): void {
  sessionCache.delete(`${logTag}:${username}`);
}

// Establishes a logged-in page, reusing a cached session when one exists
// and still checks out live, otherwise falling back to a full login —
// identical mechanism/selectors as before, just conditionally skipped.
export async function establishSession(
  browser: import("playwright").Browser,
  loginUrl: string,
  requirementsUrl: string,
  credentials: BookOnHoldCredentials,
  logTag: string,
  // Confirmed live: cache was keyed by logTag ALONE (e.g. "enugu-booking"),
  // shared across every account and every job in the process — a queued
  // pool job could reuse a DIFFERENT account's cookies, or a session the
  // server had already superseded by a later login, and get rejected
  // downstream (a real "Invalid password" at the payment step traced back
  // to exactly this). Keying by account username fixes the cross-account
  // mixup; forceFreshLogin additionally skips the cache entirely — used by
  // the worker pool per explicit product direction: every pooled booking
  // gets a brand-new login, never a reused session, full stop.
  forceFreshLogin = false
): Promise<{ context: import("playwright").BrowserContext; page: import("playwright").Page }> {
  await releaseLogin(loginKey(loginUrl, credentials.username)); // a later sign-in ends the earlier one
  const cacheKey = `${logTag}:${credentials.username}`;
  const cached = forceFreshLogin ? undefined : sessionCache.get(cacheKey);
  const cacheUsable = !!cached && Date.now() - cached.savedAt < SESSION_MAX_AGE_MS;

  const newContext = () => {
    const ctx = browser.newContext({
      viewport: { width: 1280, height: 900 },
      ...(cacheUsable ? { storageState: cached!.storageState } : {}),
    });
    return ctx;
  };

  let context = await newContext();
  context.on("dialog", (dialog) => {
    console.log(`[${logTag}] dialog appeared: "${dialog.message()}"`);
    dialog.dismiss().catch(() => {});
  });
  let page = await context.newPage();

  if (cacheUsable) {
    // Probe with a short timeout — if the cached cookies are still good
    // this resolves almost immediately (no login form to wait through); if
    // they've expired, fail fast rather than eating the full 20s
    // login-marker timeout for a session already suspected dead.
    console.log(`[${logTag}] trying cached session`);
    await page.goto(requirementsUrl, { waitUntil: "domcontentloaded" });
    const stillLoggedIn = await page
      .locator(LOGGED_IN_MARKER)
      .first()
      .waitFor({ state: "visible", timeout: 4000 })
      .then(() => true)
      .catch(() =>
        page
          .evaluate(() => document.body?.innerText ?? "")
          .then(signedInFromPageText, () => false)
      );

    if (stillLoggedIn) {
      console.log(`[${logTag}] cached session still valid, skipped login`);
      return { context, page };
    }

    console.log(`[${logTag}] cached session expired, logging in fresh`);
    sessionCache.delete(cacheKey);
    await context.close().catch(() => {});
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    context.on("dialog", (dialog) => {
      console.log(`[${logTag}] dialog appeared: "${dialog.message()}"`);
      dialog.dismiss().catch(() => {});
    });
    page = await context.newPage();
  }

  console.log(`[${logTag}] logging in`);
  await page.goto(loginUrl, { waitUntil: "domcontentloaded" });
  await page.locator("#txtSineCode").fill(credentials.username);
  await page.locator("#txtPassword").fill(credentials.password);
  await page.locator("#btnOk").click();
  const markerSeen = await page
    .locator(LOGGED_IN_MARKER)
    .first()
    .waitFor({ state: "visible", timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  if (!markerSeen) {
    // The redirect off AgentLoginBS.aspx can be slow: give it a few more
    // seconds, then judge by what the page actually says.
    await page.waitForURL((u) => !/AgentLoginBS/i.test(u.toString()), { timeout: 5000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
    const pageText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    if (signedInFromPageText(pageText)) {
      console.log(`[${logTag}] "Logged in as" marker wait gave up, but the page shows the agent signed in: going on`);
    } else {
      // Staff saw only "Timeout 20000ms exceeded" (TDIS, 2026-12-21): say what
      // the sign-in page itself shows (wrong password, locked account...).
      const said = pageText
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !/^(forgotten password\??|sign in|login|log in|ok|username|password|agent login)$/i.test(l))
        .join(" · ");
      throw new Error(
        `The airline didn't sign in with this login (AgentLoginBS: still on the sign-in page). ${said ? `The page says: "${said.slice(0, 300)}". ` : ""}Please check the login's password, or whether the airline has locked it.`
      );
    }
  }
  // Written regardless of forceFreshLogin — this fresh login is real and
  // correctly keyed per-account now, so it's still a valid, safe cache
  // entry for some OTHER (non-pooled) caller on this same account later.
  // forceFreshLogin only ever skips the READ above, never the write.
  sessionCache.set(cacheKey, { storageState: await context.storageState(), savedAt: Date.now() });

  // Always return with the page already sitting on requirementsUrl, same
  // as the cached-session path above — the caller never needs to know or
  // branch on which path was taken.
  //
  // Confirmed live (Rano Air): a direct goto to the agent-portal
  // requirements URL without a "VARSSessionID" query param 404s server-side
  // (redirects to .../CustomerPanels/Requirements.aspx, which doesn't
  // exist) even with valid session cookies — this deployment's routing
  // apparently keys off the URL param, not just the cookie, unlike Enugu
  // Air (no such param at all, works fine without it) and United Nigeria
  // (has the param post-login but doesn't actually require it). Carrying
  // forward whatever VARSSessionID the login redirect landed on (present
  // for United and Rano, absent for Enugu) covers all three without
  // needing an airline-specific branch here.
  await page.goto(withCarriedSessionId(requirementsUrl, page.url()), { waitUntil: "domcontentloaded" });
  return { context, page };
}

// Sets the Adults/Children/Infants counts on the search form before the
// initial Search/Continue click. Confirmed live (Enugu Air, via screen
// recording) that this exact "Refine Search" panel has three separate
// dropdowns labeled precisely "Adults :", "Children :", "Infants :" — #Adults
// is tried first for each as the most likely id given the platform's plain
// "#Origin"/"#Destination" naming convention, with broader fallbacks tried
// after. Fails LOUDLY with a diagnostic dump rather than silently proceeding
// with the form's default counts while claiming to book more/fewer — a
// wrong silent guess here would risk holding the wrong number of seats (or
// the wrong passenger mix) for real money.
async function setPassengerCounts(
  page: import("playwright").Page,
  counts: { adults: number; children: number; infants: number },
  logTag: string
): Promise<void> {
  const fields: Array<{ key: keyof typeof counts; candidates: string[] }> = [
    { key: "adults", candidates: ["#Adults", "#NoOfAdults", "#txtAdults", "#ddlAdults", "select[name='Adults']", "select[name*='dult' i]"] },
    { key: "children", candidates: ["#Children", "#NoOfChildren", "#txtChildren", "#ddlChildren", "select[name='Children']", "select[name*='hild' i]"] },
    { key: "infants", candidates: ["#Infants", "#NoOfInfants", "#txtInfants", "#ddlInfants", "select[name='Infants']", "select[name*='nfant' i]"] },
  ];

  for (const field of fields) {
    const value = counts[field.key];
    // Adults defaults to 1 on the form already; Children/Infants default to
    // 0 — only touch a dropdown when a non-default count is actually needed,
    // same "don't exercise a control that's never been confirmed unless we
    // have to" caution as before.
    const isDefault = field.key === "adults" ? value <= 1 : value <= 0;
    if (isDefault) continue;

    let found = false;
    for (const sel of field.candidates) {
      const locator = page.locator(sel);
      if (await locator.count().catch(() => 0)) {
        await locator.selectOption(String(value)).catch(() => locator.fill(String(value)));
        console.log(`[${logTag}] set ${field.key} count to ${value} via "${sel}"`);
        found = true;
        break;
      }
    }
    if (found) continue;

    const diagnostic = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("select, input"))
        .map((el) => ({ tag: el.tagName, id: el.id, name: (el as HTMLInputElement).name }))
        .filter((f) => f.id || f.name)
    );
    console.error(`DIAGNOSTIC [${logTag}] no ${field.key} control found among: ${JSON.stringify(diagnostic).slice(0, 2000)}`);
    throw new Error(
      `${value} ${field.key} requested but no ${field.key}-count control was found on the search form — this needs a one-time live check of the real field id before this passenger mix can be booked on this airline.`
    );
  }
}

/**
 * The portal's Multi-City search (Booking > Multi-City Booking): Route 1-4,
 * each a From, a To and a date (TDIS, 2026-12-21). The fields are the public
 * MultiCityBS.aspx page's: Origin_N, Destination_N (filled in once the origin
 * is chosen), Departs_N (a datepicker), then the Search button #MultiSearch.
 */
export async function searchMultiCity(
  page: import("playwright").Page,
  legs: { origin: string; destination: string; date: string }[],
  counts: { adults: number; children: number; infants: number },
  logTag: string
): Promise<void> {
  if (legs.length > 4) throw new Error(`${legs.length} journeys: the portal's multi-city search takes at most 4.`);
  console.log(`[${logTag}] multi-city search ${legs.map((l) => `${l.origin}->${l.destination} ${l.date}`).join(", ")}`);
  const link = page.locator("a").filter({ hasText: /multi[\s-]*city/i }).first();
  const href = (await link.count().catch(() => 0)) ? await link.getAttribute("href").catch(() => null) : null;
  const target = href && !/^javascript:/i.test(href) ? new URL(href, page.url()).toString() : new URL("MultiCityBS.aspx", page.url()).toString();
  await page.goto(withCarriedSessionId(target, page.url()), { waitUntil: "domcontentloaded" });
  await page.locator("#Origin_1").waitFor({ state: "visible", timeout: 20000 }).catch(async () => {
    const body = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(`The multi-city search page didn't open (${page.url()}): ${body}`);
  });
  for (let i = 0; i < legs.length; i++) {
    const n = i + 1;
    const leg = legs[i]!;
    await page.locator(`#Origin_${n}`).selectOption((await airportInList(page, `#Origin_${n}`, leg.origin)) ?? leg.origin);
    // The destinations are filled in once the origin is chosen.
    const to = await airportInList(page, `#Destination_${n}`, leg.destination, 15000);
    if (!to) throw new Error(`The portal offers no ${leg.origin} to ${leg.destination} on the multi-city page.`);
    await page.locator(`#Destination_${n}`).selectOption(to);
    const d = dateParts(leg.date);
    await page.evaluate(({ n, d }) => {
      const w = window as unknown as { $: (sel: string) => { datepicker: (op: string, d: Date) => void } };
      w.$(`#Departs_${n}`).datepicker("setDate", new Date(d.y, d.m, d.d));
    }, { n, d });
  }
  // A route after the last journey is left empty, so it isn't searched.
  for (let n = legs.length + 1; n <= 4; n++) {
    await page.locator(`#Destination_${n}`).evaluate((el) => {
      (el as HTMLSelectElement).value = "";
    }).catch(() => {});
  }
  const filled = await page.evaluate((count) => Array.from({ length: count }, (_, i) => ["Origin", "Destination", "Departs"].map((f) => (document.querySelector(`#${f}_${i + 1}`) as HTMLInputElement | null)?.value ?? "").join(" ")), legs.length);
  console.log(`[${logTag}] multi-city routes: ${filled.join(" | ")}`);
  if (filled.some((f) => f.split(" ").some((v) => !v))) throw new Error(`A multi-city route wasn't filled in: ${filled.join(" | ")}`);
  await setPassengerCounts(page, counts, logTag);
  await page.locator("#MultiSearch").click();
  await page.waitForURL(/FlightCal\.aspx/i, { timeout: 30000 }).catch(() => {
    /* the fare panels' wait below fails loudly if it didn't move on */
  });
}

export function withCarriedSessionId(targetUrl: string, currentPageUrl: string): string {
  const sessionId = new URL(currentPageUrl).searchParams.get("VARSSessionID");
  if (!sessionId) return targetUrl;
  const url = new URL(targetUrl);
  if (!url.searchParams.has("VARSSessionID")) url.searchParams.set("VARSSessionID", sessionId);
  return url.toString();
}

type PassengerCounts = { adults: number; children: number; infants: number };
type LegFare = { amount: number; seats: number | null; plan: ReturnType<typeof seatPlan> };

const multiCityOf = (request: BookOnHoldRequest) => (request.legs && request.legs.length > 1 ? request.legs : null);
const legCountOf = (request: BookOnHoldRequest) => multiCityOf(request)?.length ?? (request.returnDate ? 2 : 1);
const flightTimeOf = (request: BookOnHoldRequest, leg: number) => {
  const multiCity = multiCityOf(request);
  return multiCity ? (multiCity[leg]?.time ?? undefined) : leg === 0 ? request.preferredDepartureTime : request.preferredReturnTime;
};

/**
 * How many passengers to book first at the price one passenger gets, or null
 * when everyone gets it (TDIS, 2026-12-24). These sites show a party the
 * cheapest fare with room for all of it: with one ₦190,001 seat left, two
 * passengers are shown ₦220,001 each and the cheap seat isn't mentioned.
 * single / party: each way's fare for one passenger and for everyone.
 */
export function seatsAtSinglePrice(single: { amount: number; seats: number | null }[], party: { amount: number }[], needed: number): number | null {
  const dearer = single.filter((s, i) => s.amount > 0 && s.amount < (party[i]?.amount ?? 0));
  if (needed < 2 || single.length !== party.length || dearer.length === 0) return null;
  return Math.max(1, Math.min(needed - 1, ...dearer.map((s) => s.seats ?? needed - 1)));
}

/** Fills in the search form (already open) and waits for the flights. */
export async function searchTrip(page: import("playwright").Page, request: BookOnHoldRequest, counts: PassengerCounts, logTag: string): Promise<void> {
  const multiCity = multiCityOf(request);
  if (multiCity) {
    await searchMultiCity(page, multiCity, counts, logTag);
  } else {
  console.log(`[${logTag}] searching ${request.origin}->${request.destination}`);
  await page.locator("#Origin").selectOption((await airportInList(page, "#Origin", request.origin)) ?? request.origin);
  await page.locator("#Destination").selectOption((await airportInList(page, "#Destination", request.destination)) ?? request.destination);
  // The Return/One Way control is a Bootstrap .btn-check radio — its
  // <label> sits visually on top and intercepts pointer events, so a
  // plain click() fails Playwright's actionability check (confirmed via
  // a real run against Enugu Air: "label ... intercepts pointer events").
  // Same fix already proven for this exact control in
  // VarsFlightSearch.ts's "One Way" button.
  await page.locator(request.returnDate ? "#ReturnTrip1" : "#ReturnTrip2").evaluate((el) => {
    const input = el as HTMLInputElement;
    input.checked = true;
    input.dispatchEvent(new Event("click", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  await page.evaluate(
    ({ dep, ret }) => {
      const w = window as unknown as { $: (sel: string) => { datepicker: (op: string, d: Date) => void } };
      w.$("#departuredate").datepicker("setDate", new Date(dep.y, dep.m, dep.d));
      if (ret) w.$("#returndate").datepicker("setDate", new Date(ret.y, ret.m, ret.d));
    },
    {
      dep: dateParts(request.departureDate),
      ret: request.returnDate ? dateParts(request.returnDate) : null,
    }
  );

  await setPassengerCounts(page, counts, logTag);

  // Two different search-form URLs across VARS deployments use two
  // different submit controls for the exact same #Origin/#Destination/
  // #departuredate form fields: CustomerPanels/requirementsBS.aspx has a
  // "Continue" button, while the real agent-portal entry point
  // (Dashboard.aspx -> "Standard Booking" -> agentSearch.aspx — the one
  // that actually surfaces the password-gated "Book Now, Pay Later"
  // accordion below, confirmed live) has a "#refineSearchButton" instead.
  const refineButton = page.locator("#refineSearchButton");
  if (await refineButton.count().catch(() => 0)) {
    await refineButton.first().click();
  } else {
    await page
      .locator('button, a, input[type="submit"], input[type="button"]')
      .filter({ hasText: /^continue$/i })
      .first()
      .click();
  }
  await page.waitForURL(/FlightCal\.aspx/i, { timeout: 20000 }).catch(() => {
    /* some VARS deployments don't change the URL for this step — proceed and let the panel wait below fail loudly if it truly didn't navigate */
  });
  }

  // Was a flat 15s with no diagnostic on failure — confirmed live (a real
  // "Lagos to Abuja tomorrow" search) that this is genuinely too tight
  // under real portal latency, and the failure carried zero page-state
  // info to root-cause from (just Playwright's own generic timeout
  // text). Raised to match the other multi-step-search waits in this
  // file (20-30s), and now dumps page state into the thrown error same
  // as every other failure point fixed this session.
  await page
    .locator(".tab-pane.active .flt-panel")
    .first()
    .waitFor({ state: "visible", timeout: 30000 })
    .catch(async (err) => {
      const diagnostic = await page.evaluate(() => ({
        url: window.location.href,
        tabPaneCount: document.querySelectorAll(".tab-pane").length,
        activeTabPaneCount: document.querySelectorAll(".tab-pane.active").length,
        bodyText: document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 1200),
      }));
      console.error(`[${logTag}] flight results panel never appeared. DIAGNOSTIC: ${JSON.stringify(diagnostic)}`);
      throw new Error(
        `Flight results never appeared after searching ${request.origin}->${request.destination}. Page state: ${JSON.stringify(diagnostic).slice(0, 1200)}`
      );
    });
}

/** The cabin to book each way for this many seats, with its fares and seat plans; nothing is picked yet. */
/** The lead passenger is always an adult. */
const adultsOn = (request: BookOnHoldRequest) => 1 + (request.additionalPassengers ?? []).filter((p) => !p.type || p.type === "ADULT").length;

export async function tripFares(page: import("playwright").Page, request: BookOnHoldRequest, config: Pick<VarsAirlineBookingConfig, "logTag" | "premiumFirst" | "businessBeforeFirst">, seatsNeeded: number) {
  const { logTag } = config;
  const multiCity = multiCityOf(request);
  const legCount = legCountOf(request);
  const timeFor = (leg: number) => flightTimeOf(request, leg);
  const total = (fares: LegFare[]) => fares.reduce((n, f) => n + f.amount, 0);
  const resolveCabin = async (cabinClass: BookOnHoldRequest["cabinClass"], legs: number[]) => {
    // First class is a business-cabin fare (fareCabin); only XeJet tells them apart.
    const asked: CabinName =
      cabinClass === "PREMIUM" || cabinClass === "BUSINESS" ? cabinClass : cabinClass === "FIRST" ? "BUSINESS" : "ECONOMY";
    // XeJet: business asked takes business fares, first class only when the
    // flight has no business; first asked takes first class, business when
    // the flight has no first class.
    const preferred: FareBand = cabinClass === "FIRST" ? "FIRST_ONLY" : "BUSINESS_ONLY";
    const fallback: FareBand = preferred === "FIRST_ONLY" ? "BUSINESS_ONLY" : "FIRST_ONLY";
    let band: FareBand | undefined = asked === "BUSINESS" && config.businessBeforeFirst ? preferred : undefined;
    let found: LegFare[] = []; // of the plans last looked up
    const plansFor = async (c: CabinName, b = band) => {
      found = [];
      for (const leg of legs) {
        const { amount, seats, plan } = await selectCheapestFare(page, leg, c, timeFor(leg), logTag, seatsNeeded, true, b, adultsOn(request));
        found.push({ amount, seats, plan });
      }
      return found.map((f) => f.plan);
    };
    let cabin = asked;
    let plans;
    if (band) {
      plans = await plansFor("BUSINESS");
      const own = found;
      if (plans.some((p) => p.kind === "cabin")) {
        const other = await plansFor("BUSINESS", fallback);
        if (other.every((p) => p.kind !== "cabin")) {
          band = fallback;
          plans = other;
        } else found = own;
      }
      console.log(`[${logTag}] ${cabinClass === "FIRST" ? "first class" : "business"} asked: booking ${band === "FIRST_ONLY" ? "first class" : "business"}`);
    } else if (asked !== "ECONOMY" && config.premiumFirst) {
      const premium = await plansFor("PREMIUM");
      const premiumFares = found;
      const business = await plansFor("BUSINESS");
      cabin = chooseCabin(asked, true, premium, business, { premium: total(premiumFares), business: total(found) });
      plans = cabin === "PREMIUM" ? premium : business;
      if (cabin === "PREMIUM") found = premiumFares;
      console.log(`[${logTag}] ${asked.toLowerCase()} asked: booking ${cabin.toLowerCase()}`);
    } else {
      plans = await plansFor(cabin);
    }
    return { cabin, band, plans, fares: found };
  };
  const allLegs = Array.from({ length: legCount }, (_, i) => i);
  const ownReturnCabin = !multiCity && legCount === 2 && request.returnCabinClass && request.returnCabinClass !== request.cabinClass ? request.returnCabinClass : null;
  // Premium or business, whichever each way has: one way may have only the other.
  const eachWay = !multiCity && legCount === 2 && (!!ownReturnCabin || (!!config.premiumFirst && !!request.cabinClass && request.cabinClass !== "ECONOMY"));
  const resolved = eachWay
    ? [await resolveCabin(request.cabinClass, [0]), await resolveCabin(ownReturnCabin ?? request.cabinClass, [1])]
    : [await resolveCabin(request.cabinClass, allLegs)];
  if (eachWay) console.log(`[${logTag}] outbound ${resolved[0]!.cabin.toLowerCase()}, return ${resolved[1]!.cabin.toLowerCase()}`);
  const forLeg = (leg: number) => (eachWay ? resolved[leg]! : resolved[0]!);
  return { resolved, forLeg, fares: resolved.flatMap((r) => r.fares) };
}

export async function bookVarsPlatformOnHold(
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  config: VarsAirlineBookingConfig,
  onStage?: OnBookingStage,
  // See establishSession's own doc — the worker pool sets this true so a
  // pooled booking never reuses a cached session (a stale/superseded one
  // traced back to a real "Invalid password" failure at the payment step).
  forceFreshLogin = false,
  // Best-effort CANCEL/RESET/ABORT/STOP support — checked right after every
  // existing stage checkpoint below (never mid-step, since there's no safe
  // place to interrupt a Playwright action already in flight). A `true`
  // here means connector-service already marked this job's BookingJob row
  // CANCELLED; throwing BookingCancelledError lets executeBookingAutomation
  // (server.ts) short-circuit before ever calling markSuccess/markFailed,
  // so the CANCELLED status is never overwritten. Cannot undo a hold
  // already placed on the airline's own portal by the time this check
  // runs — an inherent limit of automating a 3rd-party site, not a
  // shortcut; see BookingJobRepository.recordCancelledButCompleted for
  // that honestly-documented edge case.
  isCancelled?: () => Promise<boolean>
): Promise<BookOnHoldResult> {
  const { logTag, loginUrl, requirementsUrl, mmbUrl, airlineLabel } = config;
  const reportStage = async (stage: BookingStageName) => {
    try {
      onStage?.(stage);
    } catch (err) {
      // A stage-reporting hiccup (e.g. a DB write failing) must never abort
      // the booking itself — the automation is the thing that actually
      // matters, progress messaging is best-effort on top of it.
      console.warn(`[${logTag}] onStage(${stage}) callback threw, continuing:`, err);
    }
    if (await isCancelled?.()) {
      throw new BookingCancelledError(`${airlineLabel} hold for job cancelled before "${stage}"`);
    }
  };

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const { context, page } = await establishSession(browser, loginUrl, requirementsUrl, credentials, logTag, forceFreshLogin);

    // --- Search (same public CustomerPanels flow, now under the agent
    // session) --- establishSession already leaves the page sitting on
    // requirementsUrl either way (cached-session probe, or the fresh-login
    // path's own navigation there) — no re-navigation needed here.
    await reportStage("SEARCHING");
    const extraAdults = request.additionalPassengers?.filter((p) => !p.type || p.type === "ADULT").length ?? 0;
    const childrenCount = request.additionalPassengers?.filter((p) => p.type === "CHILD").length ?? 0;
    const infantsCount = request.additionalPassengers?.filter((p) => p.type === "INFANT").length ?? 0;
    const totalPassengers = 1 + extraAdults + childrenCount + infantsCount;
    const multiCity = multiCityOf(request);
    const counts = { adults: 1 + extraAdults, children: childrenCount, infants: infantsCount };
    // More than one adult: the price for one passenger first, with its seats
    // (seatsAtSinglePrice). A look only: when it fails, the booking goes on.
    // A lone adult's children can't be booked apart, so they aren't looked at.
    let single: LegFare[] | null = null;
    if (request.splitForPrice && extraAdults > 0) {
      const form = page.url();
      try {
        await searchTrip(page, request, { adults: 1, children: 0, infants: 0 }, logTag);
        single = (await tripFares(page, request, config, 1)).fares;
      } catch (err) {
        console.warn(`[${logTag}] couldn't look up the price for one passenger, going on:`, err instanceof Error ? err.message.slice(0, 300) : err);
      }
      await page.goto(form, { waitUntil: "domcontentloaded" });
    }
    await searchTrip(page, request, counts, logTag);

    // --- Fare selection: cheapest of the two given classbands, per leg ---
    // Multi-city: one leg per journey, shown like a round trip's (confirmed on the public Enugu Air site, 2026-12-21).
    const legCount = legCountOf(request);
    await reportStage("FLIGHT_FOUND");
    // Summed as a FALLBACK total — the hold's own confirmation page doesn't
    // always show a "Total Payable" line the same way the actual payment
    // page does (confirmed live: the wording differs), so parseConfirmation
    // falls back to this real, DOM-read fare sum rather than leaving the
    // amount blank whenever its own regex doesn't find a match.
    let fareAmountFallback = 0;
    // Cabin: economy unless premium or business was asked, and never
    // another cabin instead (a sold-out economy is the customer's call — see
    // SeatsShortError). Every leg is checked for seats before any fare is
    // picked, so a short return stops the booking before the outbound is held.
    const seatsNeeded = 1 + (request.additionalPassengers ?? []).filter((p) => p.type !== "INFANT").length;
    const timeFor = (leg: number) => flightTimeOf(request, leg);
    // The cabin to book for these legs, and its seat plans. Each way has its
    // own when the return's cabin differs (TDIS, 2026-12-17).
    const { resolved, forLeg, fares } = await tripFares(page, request, config, seatsNeeded);
    // A cabin short on either way stops it; splits use the fewest seats of all.
    for (const r of resolved) if (r.plans.some((p) => p.kind === "cabin")) combinePlans(r.plans, r.cabin);
    const first = single ? seatsAtSinglePrice(single, fares, seatsNeeded) : null;
    if (first) {
      console.log(`[${logTag}] ${first} of ${seatsNeeded} at the price for one (${single!.map((f) => f.amount).join(" + ")}, for all ${fares.map((f) => f.amount).join(" + ")}): booked apart`);
      throw new SeatsShortError("split", first, resolved[0]!.cabin);
    }
    combinePlans(resolved.flatMap((r) => r.plans), resolved[0]!.cabin);
    for (let leg = 0; leg < legCount; leg++) {
      // leg 0 is outbound, leg 1 (round trip only) is the return — each is
      // an independent search with its own possible ambiguity, so each
      // gets its own preferred time rather than reusing one value for both.
      const { cabin, band } = forLeg(leg);
      // Multi-city: each fare is added to the basket before the next is picked —
      // picked straight after, the portal kept only the first (TDIS, 2026-12-21).
      // One journey or a return: a short wait, since Next is now pressed sooner.
      const added = page.waitForResponse((r) => /AddFlightToBasket/i.test(r.url()), { timeout: multiCity ? 20000 : 3000 }).catch(() => null);
      const selectedFare = await selectCheapestFare(page, leg, cabin, timeFor(leg), logTag, seatsNeeded, false, band, adultsOn(request));
      await added;
      fareAmountFallback += selectedFare.amount;
    }
    if (multiCity) {
      // Every journey must be in the basket before going on.
      const inBasket = async () => (await page.locator("body").innerText().catch(() => "")).match(/Flight No:/g)?.length ?? 0;
      let count = 0;
      for (let i = 0; i < 10 && (count = await inBasket()) < legCount; i++) await page.waitForTimeout(500);
      console.log(`[${logTag}] basket has ${count} of ${legCount} journeys`);
      if (count < legCount) {
        forgetSession(logTag, credentials.username);
        throw new Error(`Only ${count} of the ${legCount} journeys went into the basket, so I stopped and nothing was booked. Please send the B request again.`);
      }
    }

    await clickNext(page, "fare-selection", logTag, { quick: true });

    // --- Products page: remove any auto-added add-ons (e.g. Travel Insurance) ---
    // Insurance must never be booked (TDIS team, 2026-12-13). If anything is
    // still there, stop BEFORE the passenger page — nothing is held — so the
    // control room can send the B request again.
    const stopIfAddOns = async () => {
      const stillOn = await removeAddOns(page, logTag);
      if (stillOn === 0) return;
      // Close the session entirely (the browser closes in `finally`) and
      // forget its cookies, so the B request sent again starts afresh.
      forgetSession(logTag, credentials.username);
      throw new Error(
        `Travel insurance (or another add-on) could not be removed — ${stillOn} still on the booking, so I stopped and nothing was booked. Please send the B request again.`
      );
    };
    await stopIfAddOns();

    await clickNext(page, "products", logTag, { quick: true });

    // --- Passenger details ---
    await reportStage("FILLING_PASSENGER_DETAILS");
    console.log(`[${logTag}] filling passenger details`);
    // The passenger page can be slow, or the Next click lost (TDIS,
    // 2026-12-17: Enugu Air round trip timed out here twice): Next again,
    // then a longer wait; a fresh login next time if it still doesn't come.
    if (!(await page.locator("#passenger1firstname").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false))) {
      console.log(`[${logTag}] passenger page not shown after 15s, clicking Next again (${page.url()})`);
      await page.locator("#spinnerModal.in").waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
      // If an earlier Next was lost, this may be the products page seen for the first time.
      await stopIfAddOns();
      await clickNext(page, "products-retry", logTag).catch(() => {});
      await page.locator("#passenger1firstname").waitFor({ state: "visible", timeout: 30000 }).catch(async (err) => {
        forgetSession(logTag, credentials.username);
        const body = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
        throw new Error(`The passenger page never opened (${page.url()}): ${body || String(err)}`);
      });
    }
    await page.locator("#passenger1title").selectOption({ label: request.passenger.title });
    await page.locator("#passenger1firstname").fill(request.passenger.firstName);
    await page.locator("#passenger1lastname").fill(request.passenger.lastName);
    await page.locator("#passenger1mobilephonenumber").fill(request.passenger.mobileNumber.replace(/^0+/, ""));
    await page.locator("#passenger1emailaddress").fill(request.passenger.email);
    await page.locator("#passenger1emailaddressverification").fill(request.passenger.email);
    await page.locator("#passenger1specialservicerequest0").click();

    // Additional passengers on the same PNR — same form, indexed fields
    // (passenger2title/firstname/lastname, passenger3..., following the
    // confirmed passenger1 naming convention), but the fields touched per
    // passenger depend on type (confirmed live via screen recording):
    // - ADULT: also has its own mobilephonenumber field — filled with the
    //   LEAD passenger's number per explicit product direction (shared
    //   contact info), not left blank.
    // - CHILD/INFANT: has Date of Birth instead of a phone field — no
    //   phone/email exists for these types at all.
    if (request.additionalPassengers?.length) {
      for (let i = 0; i < request.additionalPassengers.length; i++) {
        const idx = i + 2;
        const p = request.additionalPassengers[i];
        const type = p.type ?? "ADULT";
        console.log(`[${logTag}] filling passenger ${idx} details (${type})`);
        await page.locator(`#passenger${idx}title`).selectOption({ label: p.title });
        await page.locator(`#passenger${idx}firstname`).fill(p.firstName);
        await page.locator(`#passenger${idx}lastname`).fill(p.lastName);
        if (type === "ADULT") {
          await page.locator(`#passenger${idx}mobilephonenumber`).fill(request.passenger.mobileNumber.replace(/^0+/, ""));
        } else {
          if (!p.dateOfBirth) {
            throw new Error(`Passenger ${idx} is a ${type} but has no dateOfBirth set — required for this passenger type.`);
          }
          await fillPassengerDateOfBirth(page, idx, p.dateOfBirth, logTag);
        }
      }
    }

    await reportStage("REVIEWING_ITINERARY");

    // The payment section is a Bootstrap accordion (#pay-accordion) of
    // payment-option panels. The VISIBLE panel-heading TEXT for the hold
    // option is wildly different per airline — confirmed live: Enugu says
    // "Book Now, Pay Later", United says "I want to book on hold", Rano
    // says "I want to Buy Now Pay Later" — so matching on heading text (an
    // earlier version of this code did, hardcoded to Enugu's exact
    // wording) silently finds NOTHING on United/Rano. The underlying radio
    // VALUE, by contrast, is confirmed identical across all three:
    // "BuyNowPayLater". Match on that instead — airline-independent by
    // construction, and it can never resolve to "Invoice" or any other
    // option since we're searching for this exact literal value, not
    // "whichever panel looks right".
    if (request.payNow) {
      return await payByInvoice({
        page,
        credentials,
        pay: request.payNow,
        config,
        totalPassengers,
        reportStage,
        signInAgain: async () => (await establishSession(browser, loginUrl, requirementsUrl, credentials, logTag, true)).page,
      });
    }

    const holdRadioSelector = 'input[name="optpaymentformofpayment"][value="BuyNowPayLater"]';
    const holdRadioCount = await page.locator(holdRadioSelector).count();
    if (holdRadioCount === 0) {
      // No page.evaluate diagnostic existed here before — this failure
      // point threw completely blind (confirmed live: a run under the
      // worker pool's queue failed here with zero data to root-cause from).
      // Same "embed diagnostic in the thrown message" pattern already
      // proven for the Record Locator and confirmation-wait failures —
      // dumps URL, every payment-option radio actually present, and
      // visible page text, so the next occurrence is diagnosable from the
      // chat error text alone.
      const diagnostic = await page.evaluate(() => ({
        url: window.location.href,
        paymentRadios: Array.from(document.querySelectorAll<HTMLInputElement>('input[name="optpaymentformofpayment"]')).map((r) => ({
          value: r.value,
          checked: r.checked,
        })),
        visibleHeadings: Array.from(document.querySelectorAll<HTMLElement>("h1, h2, h3, .panel-heading")).map((h) =>
          (h.textContent ?? "").trim()
        ).filter(Boolean).slice(0, 20),
        bodyText: document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 1200),
      }));
      const payable = readTotalPayable(await page.evaluate(() => document.body?.innerText ?? "").catch(() => ""));
      console.error(`[${logTag}] "BuyNowPayLater" payment option missing. DIAGNOSTIC: ${JSON.stringify(diagnostic)}`);
      // Other payment options but no hold (United, Enugu, XeJet, Rano do
      // this for a flight close to departure: "Invoice" only, live
      // 2026-12-15): the booking desk tells the group "only instant
      // payment" and asks the control room to book it by hand.
      if (diagnostic.paymentRadios.length > 0) {
        throw new Error(`INSTANT_PAYMENT_ONLY: the airline offers no book-on-hold for this flight, only immediate payment (${diagnostic.paymentRadios.map((r) => r.value).join(", ")}).${totalMark(diagnostic.paymentRadios.some((r) => r.value === "Invoice") ? payable : null)}`);
      }
      throw new Error(
        `No "BuyNowPayLater" payment option found on this page — refusing to guess at a different one. Page state: ${JSON.stringify(diagnostic).slice(0, 1200)}`
      );
    }

    // The radio input itself is CSS-hidden (zero-size) with no wrapping
    // <label> — the real, human-facing control is the ".panel-heading"
    // above it, and clicking it (a genuine click, not the radio) reveals a
    // REQUIRED "#txtAgentPassword" field that must be filled with the
    // agent's own login password before the hold can actually be
    // submitted. Skipping this (as an earlier version of this code did,
    // via direct radio.checked + dispatchEvent with no heading click)
    // submitted with that field empty — functionally created a real PNR in
    // one live test, but does not match the actual portal flow and risks
    // breaking if that leniency is ever tightened server-side.
    // The heading click TOGGLES the panel (Bootstrap accordion) — if the
    // hold option already happens to be the default-expanded one
    // (confirmed live it isn't always "Invoice" by default), clicking it
    // again would COLLAPSE it and hide the password field instead of
    // revealing it. Only click if the field isn't already visible.
    const passwordField = page.locator("#txtAgentPassword");
    if (!(await passwordField.isVisible().catch(() => false))) {
      // Plain JS closest()/querySelector() here rather than a Playwright
      // xpath ancestor lookup — confirmed live that an xpath like
      // ancestor::*[contains(@class,'panel')] matches the WRONG (too
      // narrow) ancestor, since "panel-body"/"panel-heading" themselves
      // contain the substring "panel". closest(".panel") does real
      // word-boundary class-token matching and doesn't have that problem.
      const headingClicked = await page.evaluate((selector) => {
        const radio = document.querySelector<HTMLInputElement>(selector);
        const panel = radio?.closest(".panel");
        const heading = panel?.querySelector<HTMLElement>(".panel-heading");
        if (!heading) return false;
        heading.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        return true;
      }, holdRadioSelector);
      if (!headingClicked) {
        throw new Error('Found the "BuyNowPayLater" radio but not its enclosing panel-heading to click');
      }
      // Live-verified (2026-08-09, XeJet): #txtAgentPassword doesn't exist
      // in the DOM AT ALL for this airline (diagnostic: panelFound=true,
      // panelVisible=true, panel already "panel-active" i.e. expanded by
      // default — but passwordFieldExists=false). Not a timing issue like
      // the earlier 10s->15s widening assumed — XeJet's flow simply
      // doesn't ask the agent to re-enter their password to select
      // BuyNowPayLater the way Enugu's does. Give the element a short
      // window to appear (covers a genuinely slow-but-present case, e.g.
      // Enugu/United/Rano), then treat continued non-existence as "this
      // airline doesn't have this step" rather than an error — only a
      // field that EXISTS but stays stubbornly invisible is worth failing
      // loudly over, since that would actually indicate something broken.
      const passwordFieldAppeared = await passwordField
        .waitFor({ state: "attached", timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      if (passwordFieldAppeared) {
        await passwordField.waitFor({ state: "visible", timeout: 7000 }).catch(async () => {
          const diagnostic = await page
            .evaluate((selector) => {
              const radio = document.querySelector<HTMLInputElement>(selector);
              const panel = radio?.closest(".panel");
              return {
                panelFound: !!panel,
                panelClasses: panel?.className ?? null,
                panelVisible: panel ? (panel as HTMLElement).offsetParent !== null : null,
                passwordFieldExists: !!document.getElementById("txtAgentPassword"),
                passwordFieldVisible: (() => {
                  const el = document.getElementById("txtAgentPassword");
                  return el ? (el as HTMLElement).offsetParent !== null : null;
                })(),
                panelHtml: panel ? (panel as HTMLElement).outerHTML.slice(0, 2000) : null,
              };
            }, holdRadioSelector)
            .catch((err) => ({ evaluateError: String(err) }));
          console.error(`[${logTag}] password field exists but never became visible. DIAGNOSTIC: ${JSON.stringify(diagnostic)}`);
          throw new Error(
            `Clicked the "BuyNowPayLater" panel heading — #txtAgentPassword exists but never became visible. Page state: ${JSON.stringify(diagnostic).slice(0, 1200)}`
          );
        });
      } else {
        console.log(`[${logTag}] #txtAgentPassword never appeared — this airline's BuyNowPayLater flow apparently doesn't require it, proceeding without filling it`);
      }
    }
    if (await passwordField.count().catch(() => 0)) {
      await passwordField.fill(credentials.password);
    }

    // The heading click above only expands/collapses the accordion panel —
    // confirmed live it does NOT also select the underlying radio (the
    // submit call came back "ErrorMsg":"Select Form Of Payment" even with
    // the panel expanded and password filled). Explicitly set it — same
    // direct-state-set approach as before (plain .click() doesn't reliably
    // stick on this CSS-hidden control).
    await page.locator(holdRadioSelector).first().evaluate((radio: HTMLInputElement) => {
      radio.checked = true;
      radio.dispatchEvent(new Event("click", { bubbles: true }));
      radio.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await page.evaluate(() => {
      const tnc = document.getElementById("chkAgreeTermsAndConditions") as HTMLInputElement | null;
      if (tnc && !tnc.checked) tnc.click();
    });

    // --- Submit the hold ---
    // The submit click triggers a PaymentWS.asmx/ValidateBooking call that
    // reports success/failure with a real (if sometimes generic) message —
    // e.g. "Select Form Of Payment" caught a missing radio selection, and
    // "Validation Failed<br/>Surname ... invalid" caught a bad passenger
    // name during live testing. Surface that message on failure instead of
    // only finding out 30s later that the confirmation page never showed.
    // The total under the itinerary, read now — passengers, phone and
    // email are filled and nothing is submitted yet. This is the price staff
    // quote with the hold; the confirmation page doesn't reliably show it.
    const preSubmitText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    const preSubmitTotal = readPageTotal(preSubmitText);
    console.log(`[${logTag}] total before submitting: ${preSubmitTotal ?? "not found"}`);
    if (preSubmitTotal == null) {
      const hint = preSubmitText.match(/[^\n]*(?:total|amount|NGN)[^\n]*/gi)?.slice(0, 8);
      console.log(`DIAGNOSTIC [${logTag}] price lines before submit: ${JSON.stringify(hint ?? [])}`);
    }

    await reportStage("CREATING_HOLD");
    console.log(`[${logTag}] submitting hold`);
    let validationError: string | null = null;
    const validationListener = async (res: import("playwright").Response) => {
      if (!/ValidateBooking/i.test(res.url())) return;
      try {
        const data = JSON.parse(await res.text());
        const payload = data.d ?? data;
        if (payload?.Result && payload.Result !== "OK") {
          validationError = payload.ErrorMsg || payload.PassengerDetailsErrorMsg || payload.PaymentDetailsErrorMsg || "Unknown validation error";
        }
      } catch {
        /* non-JSON or unexpected shape — let the confirmation-page wait below report the failure */
      }
    };
    page.on("response", validationListener);
    await clickNext(page, "payment-details", logTag, { quick: true });
    // Short sanity buffer only — NOT the sole safety net for catching a
    // validation error. Previously this was a flat, unconditional 2000ms
    // wait on every single booking, after which the listener was detached;
    // that could also silently miss a slower validation response arriving
    // just after the 2s cutoff. Now the listener stays attached through the
    // confirmation-page wait below too, and is checked again there — so
    // this is both faster in the common case and strictly more robust for
    // a slow validation response, not a speed/safety tradeoff.
    await page.waitForTimeout(500);
    if (validationError) {
      page.off("response", validationListener);
      throw new Error(`Booking validation failed: ${validationError}`);
    }

    // Wait for the confirmation summary page to appear. Scaled by party
    // size — confirmed live that a multi-passenger hold (especially with
    // children, each needing their own record validated server-side) can
    // genuinely take longer than the flat 30s a single-passenger hold
    // needs. First scaling attempt (+12s/passenger, capped 90s) still
    // wasn't enough for a real 5-passenger family booking, so this is more
    // generous — +20s per passenger beyond the first, capped at 150s — and
    // still bounded so a genuinely stuck/malformed request fails in
    // reasonable time rather than hanging indefinitely. This is an async
    // background job (connector-service), not a request holding an HTTP
    // connection open, so a longer wait here has no other infrastructure
    // ceiling to worry about.
    const confirmationTimeoutMs = Math.min(30000 + (totalPassengers - 1) * 20000, 150000);
    console.log(`[${logTag}] waiting up to ${confirmationTimeoutMs}ms for confirmation (party size ${totalPassengers})`);
    await page
      .locator("text=/PNR|Booking Reference|TTL Payment Instructions|Manage My Booking/i")
      .first()
      .waitFor({ state: "visible", timeout: confirmationTimeoutMs })
      .catch(async (err) => {
        if (validationError) throw new Error(`Booking validation failed: ${validationError}`);
        const diagnostic = await page.evaluate(() => ({
          url: window.location.href,
          visibleButtons: Array.from(
            document.querySelectorAll<HTMLElement>('button, a, input[type="submit"], input[type="button"]')
          )
            .map((el) => (el.textContent ?? (el as HTMLInputElement).value ?? "").trim())
            .filter(Boolean),
          bodyText: document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 1500),
        }));
        console.error(`[${logTag}] confirmation page never appeared. DIAGNOSTIC: ${JSON.stringify(diagnostic)}`);
        // Diagnostic goes INTO the thrown message (not just console.error)
        // so it surfaces all the way to the chat error text — no server-log
        // access needed to see what was actually on the page when this
        // gave up, same reasoning as the issue-ticket diagnostics.
        throw new Error(
          `Confirmation page never appeared after ${confirmationTimeoutMs}ms (party size ${totalPassengers}). Page state: ${JSON.stringify(diagnostic).slice(0, 1200)}`
        );
      });
    page.off("response", validationListener);
    if (validationError) {
      throw new Error(`Booking validation failed: ${validationError}`);
    }

    // Click the final Confirm/Submit button to actually complete the booking —
    // not required: some flights land straight on Manage My Booking (PNR
    // already visible in the wait above) with no further step here.
    console.log(`[${logTag}] confirming booking submission`);
    const pressed = await clickNext(page, "confirmation-summary", logTag, { required: false, quick: true });

    // Wait for the final success page. With no Next to press and the booking
    // reference already on the page (a link of its own), there is none to come:
    // Enugu Air sat here 30s on such bookings (TDIS, 2026-12-23). The reference
    // is still checked on Manage My Booking below.
    const alreadyBooked = !pressed && (await showsReference(page));
    await page
      .locator("text=/booking.*(?:confirmed|successful|completed)|thank you/i")
      .first()
      .waitFor({ state: "visible", timeout: alreadyBooked ? 1500 : 30000 })
      .catch(async () => {
        // If the final success page doesn't appear, still check if we have a PNR
        // Some deployments may not show a final success page, but the booking
        // should be confirmed if we got here without an error
        console.warn(`[${logTag}] no final success page detected, but continuing`);
      });

    const raw = await page.locator("body").innerText();
    // Parse the PNR out of the raw text immediately (cheap regex, no
    // screenshot needed for it) so verification can start right away —
    // it runs on its own fresh page in the same context, fully independent
    // of the screenshot below, so there's no reason to run them one after
    // the other. Previously this was sequential: wait for the screenshot,
    // THEN separately wait for verification (full navigation + form fill +
    // networkidle). Running them concurrently costs only the slower of the
    // two instead of the sum of both.
    const pnr = parseConfirmation(raw, null, fareAmountFallback).pnr;

    // Independent verification, not just trusting the in-flow page — see
    // the mmbUrl comment above for exactly why that page alone isn't
    // trustworthy (confirmed for Enugu Air: it can show booking-management
    // nav chrome with no actual booking behind it).
    // Switched to a mobile viewport for the confirmation screenshot only —
    // per explicit product preference (the WhatsApp-shared image reads
    // better in the portal's mobile-responsive layout than the desktop one
    // the automation actually runs in). Done here, AFTER every real
    // interaction is finished (search/fare/passenger/payment are all
    // behind us — this is just reading the already-confirmed page), so it
    // can't affect any of the desktop-viewport selectors the rest of the
    // flow depends on. verifyBookingReference below opens its own page in
    // this same context for the MMB lookup, unaffected by resizing this one.
    await page.setViewportSize({ width: 390, height: 844 }).catch(() => {});
    await page.waitForTimeout(300); // let the responsive layout settle before capturing

    console.log(`[${logTag}] verifying PNR "${pnr}" via public Manage My Booking lookup (in parallel with screenshot capture)`);
    const [agentPicture, lookup] = await Promise.all([
      // Best-effort — a screenshot failure must never turn a real
      // successful hold into a failed job, so swallow and fall back to null.
      holdPicture(page, config.hidePrice === true).catch(() => page.screenshot({ fullPage: true }).catch(() => null)),
      pnr ? verifyBookingReference(context, mmbUrl, pnr, request.passenger.lastName, logTag, config.hidePrice === true) : Promise.resolve({ found: false, picture: null }),
    ]);
    const verified = lookup.found;
    // The picture comes from the public Manage Booking page (TDIS, 2026-12-23):
    // PNR, route and every passenger name at a glance, on Enugu, United,
    // XeJet and Rano alike. The agent page's own picture only if that failed.
    const screenshot = lookup.picture ?? agentPicture;
    const result = parseConfirmation(raw, screenshot, fareAmountFallback);
    if (preSubmitTotal != null) {
      result.totalPayable = preSubmitTotal;
      result.currency = "NGN";
    }
    if (!verified) {
      throw new Error(
        result.pnr
          ? `Booking submission could not be verified — ${airlineLabel}'s Manage My Booking lookup reports no booking found for reference "${result.pnr}" / surname "${request.passenger.lastName}". The hold likely did not complete.`
          : "Booking submission produced no recognizable booking reference — the hold likely did not complete."
      );
    }
    console.log(`[${logTag}] PNR "${result.pnr}" verified`);
    return result;
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Buys the ticket: "pay by invoice" and Next, pressed once and never again
 * (TDIS, 2026-12-28). Everything is checked before the press; after it, only
 * the portal showing the invoice on the booking counts as bought.
 */
export async function payByInvoice(input: {
  page: import("playwright").Page;
  credentials: BookOnHoldCredentials;
  pay: PayNow;
  config: VarsAirlineBookingConfig;
  totalPassengers: number;
  reportStage: (stage: BookingStageName) => Promise<void>;
  /** A new signed-in page: the portal drops a session it has opened a booking in. */
  signInAgain: () => Promise<import("playwright").Page>;
}): Promise<BookOnHoldResult> {
  const { page, credentials, pay, config, totalPassengers, reportStage, signInAgain } = input;
  const { logTag, airlineLabel } = config;
  const invoice = 'input[name="optpaymentformofpayment"][value="Invoice"]';
  if ((await page.locator(invoice).count()) !== 1) throw new Error(`${airlineLabel} shows no "pay by invoice" for this flight`);

  // Its panel is opened only when closed: the heading closes an open one.
  await page.evaluate((selector) => {
    const panel = document.querySelector(selector)?.closest(".panel");
    if (panel && !panel.querySelector(".panel-collapse.in")) panel.querySelector<HTMLElement>(".panel-heading")?.click();
  }, invoice);
  await page.waitForTimeout(700);
  await page.locator(invoice).evaluate((radio: HTMLInputElement) => {
    radio.checked = true;
    radio.dispatchEvent(new Event("click", { bubbles: true }));
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const password = page.locator("#txtAgentPassword");
  if (await password.count()) await password.fill(credentials.password);
  await page.evaluate(() => {
    const tnc = document.getElementById("chkAgreeTermsAndConditions") as HTMLInputElement | null;
    if (tnc && !tnc.checked) tnc.click();
  });
  await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
  await page.locator("#spinnerModal.in").waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});

  // Read last, as it stands when Next is pressed.
  const now = await page.evaluate(() => ({
    chosen: document.querySelector<HTMLInputElement>('input[name="optpaymentformofpayment"]:checked')?.value ?? null,
    text: document.body?.innerText ?? "",
  }));
  if (now.chosen !== "Invoice") throw new Error(`"pay by invoice" couldn't be chosen (${now.chosen ?? "nothing"} is)`);
  const total = readTotalPayable(now.text);
  if (total == null) throw new Error("the total to pay couldn't be read on the payment page");
  if (Math.abs(total - pay.total) >= 1) throw new Error(`PAY_PRICE_CHANGED: ${pay.total} was approved, the airline now asks ${total}.${totalMark(total)}`);

  await reportStage("CREATING_HOLD"); // a cancel from the group is refused from here on
  let refused: string | null = null;
  page.on("response", async (res) => {
    if (!/ValidateBooking/i.test(res.url())) return;
    try {
      const data = JSON.parse(await res.text());
      const p = data.d ?? data;
      if (p?.Result && p.Result !== "OK") refused = p.ErrorMsg || p.PassengerDetailsErrorMsg || p.PaymentDetailsErrorMsg || "no reason given";
    } catch {
      /* the page itself is read below */
    }
  });
  console.log(`[${logTag}] paying ${total} by invoice, Next pressed once`);
  pay.submitted = true;
  const pressed = await page
    .evaluate(() => {
      const next = Array.from(document.querySelectorAll<HTMLButtonElement>('[id^="PageNavButton"][id$="PassengerPaymentDetailsNext"]')).filter((b) => b.offsetParent !== null && !b.disabled).pop();
      if (!next) return false;
      next.click();
      return true;
    })
    .catch(() => true); // the page left while answering: it was pressed
  if (!pressed) {
    pay.submitted = false;
    throw new Error("the Next button wasn't on the payment page");
  }

  const until = Date.now() + Math.min(60000 + (totalPassengers - 1) * 20000, 150000);
  let shown = false;
  while (!refused && !shown && Date.now() < until) {
    await page.waitForTimeout(500);
    shown = await showsReference(page);
  }
  if (refused) throw new Error(`${airlineLabel} refused it: ${String(refused).replace(/<[^>]+>/g, " ").slice(0, 300)}`);
  const raw = await page.locator("body").innerText().catch(() => "");
  const result = parseConfirmation(raw, null);
  if (!result.pnr || !/^[A-Z0-9]{6}$/.test(result.pnr)) {
    throw new Error(`no booking reference was shown. The page (${page.url().split("?")[0]}) says: ${raw.replace(/\s+/g, " ").slice(0, 400)}`);
  }
  // The page it lands on, when it shows the invoice; else the booking is opened
  // again on a new sign-in (looking only: Next is never pressed again).
  const pnr = result.pnr;
  let picture = await paidPicture(page, pnr).catch(() => null);
  let why = "";
  for (let i = 0; i < 2 && !picture; i++) {
    try {
      const again = await signInAgain();
      try {
        picture = await paidTicketPicture(again, pnr, logTag);
      } finally {
        await again.context().close().catch(() => {});
      }
    } catch (err) {
      why = err instanceof Error ? err.message.slice(0, 200) : String(err);
    }
  }
  if (!picture) throw new Error(`the portal doesn't show ${result.pnr} as paid yet${why ? ` (${why})` : ""}`);
  console.log(`[${logTag}] bought by invoice`);
  return { ...result, holdExpiresAt: null, totalPayable: total, currency: "NGN", screenshot: picture };
}

/**
 * The booking on the agent's own Manage Booking page, whose Payment Summary has
 * the invoice amount (the public page never shows it): null when it isn't paid.
 * The picture is that page without the agent's strip ("Void Booking") on top.
 */
export async function paidTicketPicture(page: import("playwright").Page, pnr: string, logTag: string): Promise<Buffer | null> {
  const { openBooking } = await import("./VarsReschedule"); // it imports this file too
  await openBooking(page, pnr, logTag);
  return paidPicture(page, pnr);
}

async function paidPicture(page: import("playwright").Page, pnr: string): Promise<Buffer | null> {
  let paid = false;
  for (let i = 0; i < 16 && !paid; i++) {
    paid = shownAsPaid(await page.locator("body").innerText({ timeout: 3000 }).catch(() => ""));
    if (!paid) await page.waitForTimeout(500);
  }
  if (!paid) return null;
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
  await page.evaluate((ref) => {
    const leaves = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((el) => el.offsetParent !== null && Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim()));
    const start = leaves.find((el) => /^manage my booking$/i.test((el.textContent ?? "").trim()));
    if (!start) return;
    for (const el of leaves) {
      const text = (el.textContent ?? "").trim();
      if ((text !== ref && !/^void booking$/i.test(text)) || !(el.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      let part = el;
      while (part.parentElement && part.parentElement !== document.body && !part.parentElement.contains(start)) part = part.parentElement;
      part.style.display = "none";
    }
  }, pnr);
  return wholePagePicture(page);
}

/** What the Manage My Booking lookup shows: the booking, "not found", or still its login box. */
export function lookupShows(text: string, pnr: string): "booking" | "not_found" | "loading" {
  if (BOOKING_NOT_FOUND_MARKER.test(text)) return "not_found";
  return text.toUpperCase().includes(pnr.toUpperCase()) && !/please wait/i.test(text) ? "booking" : "loading";
}

async function lookupState(page: import("playwright").Page, pnr: string, timeoutMs = 20_000): Promise<"booking" | "not_found" | "loading"> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    // What is typed in the PNR box isn't part of innerText. Reading fails while the page changes: read again.
    const shows = lookupShows(await page.locator("body").innerText({ timeout: 2000 }).catch(() => ""), pnr);
    if (shows !== "loading" || Date.now() > until) return shows;
    await page.waitForTimeout(250);
  }
}

// Confirms a PNR is real via the public Manage My Booking lookup (Surname +
// Booking Reference, no agent login needed) rather than trusting whatever
// page the in-flow agent session happened to land on. Runs in a fresh page
// in the same browser context so it's closed along with everything else.
export async function verifyBookingReference(
  context: import("playwright").BrowserContext,
  mmbUrl: string,
  pnr: string,
  surname: string,
  logTag: string,
  hidePrice = false
): Promise<{ found: boolean; picture: Buffer | null }> {
  const page = await context.newPage();
  try {
    await page.goto(mmbUrl, { waitUntil: "domcontentloaded" });
    await page.locator("#txtSurname").fill(surname);
    await page.locator("#txtPNR").fill(pnr);
    await page.locator("#btnOk").click();
    // The lookup logs in behind a "Login... Please Wait" box. A quiet network
    // says nothing here: it can be quiet before the login has started, and the
    // group got a picture of that box (AH2J5U, 2026-12-27). Only the booking
    // itself, or "not found", ends the wait.
    let state = await lookupState(page, pnr);
    if (state === "loading") {
      console.warn(`[${logTag}] Manage Booking still loading for "${pnr}", trying once more`);
      state = await (async () => {
        await page.goto(mmbUrl, { waitUntil: "domcontentloaded" });
        await page.locator("#txtSurname").fill(surname);
        await page.locator("#txtPNR").fill(pnr);
        await page.locator("#btnOk").click();
        return lookupState(page, pnr);
      })().catch(() => "loading" as const);
    }
    if (state === "not_found") return { found: false, picture: null };
    // Never opened: the airline's hold page already gave this PNR, so the hold
    // stands (failing it would book the seat twice), with that page's picture.
    if (state === "loading") {
      console.warn(`[${logTag}] Manage Booking never opened for "${pnr}": the hold page's own picture is used`);
      return { found: true, picture: null };
    }
    await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {}); // logos and pictures
    const picture = await wholePagePicture(page, hidePrice).catch((e) => {
      console.warn(`[${logTag}] Manage Booking picture failed: ${e}`);
      return null;
    });
    return { found: true, picture };
  } catch (err) {
    // A verification-mechanism failure (network hiccup, page structure
    // change) must never silently report a fabricated success — only an
    // actual pass through the "not found" check counts as verified.
    console.error(`[${logTag}] PNR verification threw, treating as unverified: ${err}`);
    return { found: false, picture: null };
  } finally {
    await page.close().catch(() => {});
  }
}

export function dateParts(dateISO: string): { y: number; m: number; d: number } {
  const [y, m, d] = dateISO.split("-").map(Number);
  return { y, m: m - 1, d };
}

// Sets a Child/Infant passenger's Date of Birth. Confirmed live (via screen
// recording) that this control is a text box + calendar-icon date picker —
// the SAME jQuery UI datepicker widget already used for departuredate/
// returndate above, just on a different field id (not independently
// confirmed — every id here is a best-effort guess following the confirmed
// passengerNfirstname/lastname naming convention).
//
// CORRECTED (2026-08-15, live, Rano): the jQuery datepicker("setDate", ...)
// call was trusted blind — wrapped in try/catch, "ok: true" whenever it
// didn't throw. Confirmed live via a captured screenshot of the actual
// stuck page that this is NOT sufficient: calling .datepicker() on an
// element the plugin was never initialized on (a wrong-but-still-matching
// selector guess) can silently no-op instead of throwing, so the code
// believed the date was set while the real field stayed empty and blocked
// the entire booking behind a "required field" validation error — the
// booking then proceeded for another 50+ seconds before failing with a
// completely unrelated-looking "confirmation page never appeared" error,
// nowhere near this actual root cause. Now verifies the input's real value
// after every attempt instead of trusting the absence of a thrown error,
// and falls back to a direct value+event-dispatch (same "direct-state-set
// beats a plugin method" pattern already used for the hold radio and T&C
// checkbox elsewhere in this file) before giving up.
async function fillPassengerDateOfBirth(page: import("playwright").Page, idx: number, dateISO: string, logTag: string): Promise<void> {
  const { y, m, d } = dateParts(dateISO);
  const candidates = [`#passenger${idx}dateofbirth`, `#passenger${idx}dob`, `#Passenger${idx}DateOfBirth`];

  const hasValue = (sel: string) =>
    page
      .locator(sel)
      .inputValue()
      .then((v) => v.trim().length > 0)
      .catch(() => false);

  for (const sel of candidates) {
    if (!(await page.locator(sel).count().catch(() => 0))) continue;

    await page.evaluate(
      ({ selector, y, m, d }) => {
        const w = window as unknown as { $?: (sel: string) => { datepicker: (op: string, d: Date) => void } };
        try {
          w.$?.(selector).datepicker("setDate", new Date(y, m, d));
        } catch {
          /* fall through to the verification check below either way */
        }
      },
      { selector: sel, y, m, d }
    );

    if (await hasValue(sel)) {
      console.log(`[${logTag}] set passenger ${idx} date of birth (${dateISO}) via "${sel}" (datepicker API)`);
      return;
    }

    // Datepicker API didn't stick — set the raw value directly and fire
    // the events a real text-entry would, bypassing the plugin entirely.
    const formatted = `${String(d).padStart(2, "0")}/${String(m + 1).padStart(2, "0")}/${y}`;
    await page.evaluate(
      ({ selector, formatted }) => {
        const el = document.querySelector<HTMLInputElement>(selector);
        if (!el) return;
        el.value = formatted;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { selector: sel, formatted }
    );

    if (await hasValue(sel)) {
      console.log(`[${logTag}] set passenger ${idx} date of birth (${dateISO}) via "${sel}" (direct value fallback)`);
      return;
    }
  }

  // Total failure — dump every input on the page whose id/name/placeholder
  // even mentions birth/dob, so the NEXT occurrence (if the real field id
  // differs from all three guesses above) is fixable from this diagnostic
  // alone instead of needing another live round-trip to discover it.
  const diagnostic = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll<HTMLInputElement>("input"))
        .filter((el) => /birth|dob/i.test(`${el.id} ${el.name} ${el.placeholder}`))
        .map((el) => ({ id: el.id, name: el.name, placeholder: el.placeholder, value: el.value }))
    )
    .catch(() => []);
  throw new Error(
    `Could not find/set a Date of Birth control for passenger ${idx} (tried ${candidates.join(", ")}). Birth/DOB-like inputs actually on the page: ${JSON.stringify(diagnostic)}`
  );
}

// Two selection modes: "explicit" is the original behavior — compare
// exactly the two named classbands (airline-verified, e.g. Enugu's
// "Economy Promo"/"Economy Saver") and pick whichever is cheaper.
// "category" is for Premium/Business cabin requests — the exact
// data-classband codes for those tiers were never live-verified (and the
// visible fare-card names have already been seen to drift from the coded
// value, e.g. "Economy Saver" vs. a page showing "Economy Standard"), so
// instead of guessing exact strings, every classband card on the panel is
// enumerated and matched by keyword against its readable name — safer
// than risking a wrong-tier silent selection.
/** Which cabin a fare (classband) name belongs to. First class counts as business (XeJet's only non-economy band). */
export function fareCabin(name: string): CabinName {
  const n = name.toLowerCase();
  if (/business|first|executive/.test(n)) return "BUSINESS";
  if (/premium/.test(n)) return "PREMIUM";
  return "ECONOMY";
}

/** Within business: only true business fares, or only first class. */
export type FareBand = "BUSINESS_ONLY" | "FIRST_ONLY";
export function inBand(name: string, band: FareBand | undefined): boolean {
  if (!band) return true;
  const first = /first/i.test(name);
  return band === "FIRST_ONLY" ? first : !first;
}

export async function selectCheapestFare(
  page: import("playwright").Page,
  legIndex: number,
  cabin: CabinName,
  preferredDepartureTime: string | undefined,
  logTag: string,
  seatsNeeded: number,
  checkOnly = false,
  band?: FareBand,
  adults = Infinity
): Promise<{ band: string; amount: number; seats: number | null; plan: ReturnType<typeof seatPlan> }> {
  const panels = page.locator(".tab-pane.active .flt-panel");
  const panelCount = await panels.count();

  // With more than one flight for this leg, the caller must have already
  // resolved which one to book (see preferredDepartureTime doc above) —
  // proceeding without it risks silently booking the wrong departure time.
  let panelIndex = legIndex;
  if (panelCount > 1) {
    if (!preferredDepartureTime) {
      throw new Error(
        `${panelCount} flights found for leg ${legIndex} but no preferredDepartureTime was given — resolve the ` +
          `ambiguity (list the options via searchVarsPlatformFlights and ask the user) before booking.`
      );
    }
    const matchedIndex = await panels.evaluateAll((els, targetTime) =>
      els.findIndex((el) => el.querySelector(".cal-Depart-time .time")?.textContent?.trim() === targetTime)
    , preferredDepartureTime);
    if (matchedIndex === -1) {
      const available = await panels.evaluateAll((els) =>
        els.map((el) => el.querySelector(".cal-Depart-time .time")?.textContent?.trim() ?? "unknown")
      );
      throw new Error(
        `No flight on leg ${legIndex} departs at "${preferredDepartureTime}" (available: ${available.join(", ")})`
      );
    }
    panelIndex = matchedIndex;
  }

  const panel = panels.nth(panelIndex);
  // Enumerate every classband card on the panel (not just the two
  // originally-named ones) — needed for "category" mode, and harmless for
  // "explicit" mode since it's filtered right back down to the same named
  // pair. Card identity is tracked by index rather than the data-classband
  // attribute value, since that attribute isn't guaranteed present on
  // every deployment/tier (VarsFlightSearch.ts already falls back to a
  // ".class-band-name" text element for the same reason).
  const cards = await panel.evaluate((panelEl) =>
    Array.from(panelEl.querySelectorAll<HTMLElement>('[class*="classband-panel"]')).map((card, index) => {
      const name =
        card.getAttribute("data-classband") ?? card.querySelector(".class-band-name")?.textContent?.trim() ?? "Unknown";
      const rawAmount = card.querySelector<HTMLElement>("[data-original-amount]")?.getAttribute("data-original-amount");
      // A sold-out fare can still show a price (data-original-amount) but
      // has no clickable "Select this fare" element — same soldOut signal
      // VarsFlightSearch.ts's extractFlightOptions already uses. Confirmed
      // via a real run: picking a sold-out band by price alone hung
      // waiting for .flight-class-select-fare-text that doesn't exist.
      const soldOut = !!card.querySelector(".seats-none") || /sold out/i.test(card.textContent ?? "");
      const seatsText = card.querySelector(".seats-count")?.textContent?.match(/(\d+)/);
      return {
        index,
        name,
        amount: rawAmount && !soldOut ? parseFloat(rawAmount) : null,
        seats: soldOut ? 0 : seatsText ? parseInt(seatsText[1], 10) : null, // null: not shown
      };
    })
  );
  // The asked cabin only (economy unless premium/business was asked) — never
  // a fare from another cabin.
  const matching = cards.filter((c) => fareCabin(c.name) === cabin && inBand(c.name, band));
  if (matching.length === 0) {
    console.log(`DIAGNOSTIC [${logTag}] leg ${legIndex} classbands: ${JSON.stringify(cards)}`);
    if (cabin === "ECONOMY") throw new Error(`No economy fares on leg ${legIndex}. On-page classbands: ${cards.map((c) => c.name).join(", ")}`);
    // The flight simply has no such cabin.
    if (checkOnly) return { band: "", amount: 0, seats: 0, plan: { kind: "cabin", count: 0 } };
    throw new SeatsShortError("cabin", 0, cabin);
  }
  const available = matching.filter((c) => c.amount != null).sort((x, y) => (x.amount as number) - (y.amount as number));
  const plan = seatPlan(available, seatsNeeded, adults);
  console.log(
    `[${logTag}] leg ${legIndex} ${cabin.toLowerCase()} fares: ${matching
      .map((c) => `${c.name} ${c.amount ?? "sold out"} seats=${c.seats ?? "?"}`)
      .join(" | ")} -> ${plan.kind}${plan.kind === "ok" ? "" : ` ${plan.count}`} (need ${seatsNeeded})`
  );
  const cheapest = available[plan.kind === "ok" ? plan.index : 0];
  if (checkOnly) return { band: "", amount: cheapest?.amount ?? 0, seats: cheapest?.seats ?? null, plan };
  if (plan.kind !== "ok") throw new SeatsShortError(plan.kind, plan.count, cabin);
  const winner = available[plan.index] as { index: number; name: string; amount: number };

  // Two confirmed-different selection mechanisms across VARS deployments:
  // Enugu Air uses a "Select this fare" custom toggle span (sibling
  // "Selected"/radio-icon spans swap visibility via a "hidden" class) with
  // a zero-size layout box of its own — Playwright's real-mouse-click
  // actionability check fails on it, but the click handler is bound above
  // the text node, so dispatching the event directly via JS works
  // reliably. United Nigeria's deployment has no such inner element at
  // all (confirmed via live DOM inspection) — there, the classband-panel
  // itself is the click target (it's tabindex="0", i.e. built to be
  // focusable/clickable as a whole unit), gaining a "panel-active" class
  // on click. Try Enugu's mechanism first since it's the one proven
  // through an actual completed booking; fall back to United's.
  const clicked = await panel.evaluate((panelEl, cardIndex) => {
    const cards = Array.from(panelEl.querySelectorAll<HTMLElement>('[class*="classband-panel"]'));
    const card = cards[cardIndex];
    if (!card) return false;
    const selectEl = card.querySelector<HTMLElement>(".flight-class-select-fare-text");
    if (selectEl) {
      selectEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return true;
    }
    card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  }, winner.index);

  if (!clicked) {
    throw new Error(`"${winner.name}" fare card not found on leg ${legIndex}`);
  }

  // Best-effort confirmation — whichever signal this deployment actually
  // uses (Enugu's toggled span, or United's "panel-active" class on the
  // card itself). Non-blocking either way: a deployment using neither just
  // times out and proceeds, same as before.
  const winnerCard = panel.locator('[class*="classband-panel"]').nth(winner.index);
  await Promise.race([
    winnerCard.locator(".flight-class-selected-text").waitFor({ state: "visible", timeout: 8000 }),
    // United's mechanism marks the card ITSELF active (not a descendant) —
    // checked for presence anywhere on the panel rather than pinned to
    // winner.index, since this is a best-effort, non-blocking signal only.
    panel.locator('[class*="classband-panel"].panel-active').first().waitFor({ state: "attached", timeout: 8000 }),
  ]).catch(() => {
    /* best-effort confirmation — some deployments may not signal selection this way */
  });

  return { band: winner.name, amount: winner.amount, seats: cheapest?.seats ?? null, plan };
}

/**
 * Removes every add-on on the products page; returns how many are left.
 * Rano Air (TDIS, 2026-12-21) adds insurance inside a collapsed "Insurance"
 * section whose Remove button stays hidden until its + is pressed, so the
 * sections are opened first, hidden buttons are counted too, and the basket
 * must show no insurance line.
 */
export async function removeAddOns(page: import("playwright").Page, logTag: string): Promise<number> {
  await page.locator(".RemoveProductButton2").first().waitFor({ state: "attached", timeout: 15000 }).catch(() => {
    /* nothing auto-added — fine */
  });
  const removeButtons = page.locator(".RemoveProductButton2");
  const spinner = () => page.locator("#spinnerModal.in").waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
  // Open every closed section around a Remove button (Rano nests two, and
  // the inner one's id, "-1", isn't a usable selector): shown directly, the
  // same as pressing its +.
  const openSections = () =>
    page
      .evaluate(() => {
        for (const button of Array.from(document.querySelectorAll<HTMLElement>(".RemoveProductButton2"))) {
          for (let el = button.parentElement; el; el = el.parentElement) {
            if (el.classList.contains("collapse") && !el.classList.contains("in")) {
              el.classList.add("in");
              el.style.height = "auto";
            }
          }
        }
      })
      .catch(() => {});
  const basketHasInsurance = async () => /\bInsurance\s*:/i.test((await page.locator("#divBasket2").innerText().catch(() => "")) ?? "");
  const left = async () => {
    const buttons = await removeButtons.count();
    return Math.max(buttons, (await basketHasInsurance()) ? 1 : 0);
  };
  for (let round = 0; round < 4; round++) {
    if ((await left()) === 0) break;
    await openSections();
    const visible = removeButtons.filter({ visible: true });
    const n = await visible.count();
    for (let i = 0; i < n && (await visible.count()) > 0; i++) {
      // A loading spinner ("#spinnerModal.in") can intercept the click even
      // though the button is visible (United, real run): wait for it to clear.
      await spinner();
      // Always the first visible one — each removal re-renders the list.
      await visible
        .first()
        .click({ timeout: 5000 })
        .catch((err) => console.warn(`[${logTag}] remove-product click failed (round ${round + 1}): ${err}`));
      await spinner();
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(500);
  }
  const remaining = await left();
  console.log(`[${logTag}] add-ons left on the products page: ${remaining}`);
  return remaining;
}

/** The page the reference is read from shows it as a link or button of its own ("AB6RF8"). */
export async function showsReference(page: import("playwright").Page): Promise<boolean> {
  const pnr = parseConfirmation(await page.locator("body").innerText().catch(() => ""), null).pnr;
  if (!pnr || !/^[A-Z0-9]{6}$/.test(pnr)) return false;
  return page
    .evaluate((ref) => Array.from(document.querySelectorAll<HTMLElement>("a, button")).some((el) => (el.textContent ?? "").trim() === ref), pnr)
    .catch(() => false);
}

/**
 * Presses Next. Returns whether there was one to press. quick: these pages'
 * last Next can't be clicked, so every booking waited the full 5s three times
 * before the direct click below did it (TDIS, 2026-12-23); now the page is let
 * finish loading and its spinner clear, and the direct click comes after 1.5s.
 */
export async function clickNext(
  page: import("playwright").Page,
  stage: string,
  logTag: string,
  opts?: { required?: boolean; quick?: boolean }
): Promise<boolean> {
  const required = opts?.required ?? true;
  const next = page
    .locator('button, a, input[type="submit"], input[type="button"]')
    .filter({ hasText: /^next$/i })
    .last();

  try {
    // Was 15s: live logs (2026-12-13) showed the normal click timing out
    // here on three pages of one booking, each time followed by the direct
    // click below working at once — 45s of every booking spent waiting.
    // A page that has no Next at all (confirmation-summary) is told sooner.
    // Keep `.last()` over ALL Next controls (not just visible ones): on a
    // United round trip the last VISIBLE Next on the products page is the
    // wrong one — clicking it left the passenger form unopened, three
    // failed holds on 2026-12-13 — while the fallback below (the FIRST
    // Next, dispatched) is the one that works there.
    if (opts?.quick) {
      await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
      await page.locator("#spinnerModal.in").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    }
    await next.click({ timeout: opts?.quick ? 1500 : required ? 5000 : 3000 });
  } catch (err) {
    // Same custom-toggle-control pattern seen on the Return/OneWay,
    // payment-method, and fare-select controls in this flow — try a
    // JS-dispatched click before giving up, and log every button/link/input
    // candidate on the page so a genuine "no Next button here" case is
    // diagnosable instead of a bare timeout.
    const dispatched = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('button, a, input[type="submit"], input[type="button"]')
      );
      const match = candidates.find((el) => /^\s*next\s*$/i.test(el.textContent ?? (el as HTMLInputElement).value ?? ""));
      if (!match) return null;
      match.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return true;
    });

    if (!dispatched) {
      const candidates = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('button, a, input[type="submit"], input[type="button"]'))
          .map((el) => (el.textContent ?? (el as HTMLInputElement).value ?? "").trim())
          .filter(Boolean)
          .slice(0, 30)
      );
      console.log(`DIAGNOSTIC [${logTag}] stage="${stage}" no Next control found among: ${JSON.stringify(candidates)}`);
      // Confirmed for Enugu Air: after "payment-details" submits the hold,
      // some flights land directly on the Manage My Booking page (PNR
      // already visible — see the caller's success-text wait right before
      // this call) with no further confirm step, while others show one
      // more "Next" here. Since we only reach "confirmation-summary" after
      // that PNR/Manage-Booking text already matched, treat a missing Next
      // there as "already done," not a failure.
      if (!required) {
        console.log(`[${logTag}] no further Next at stage="${stage}" — booking already confirmed, continuing`);
        return false;
      }
      throw err;
    }
  }

  await page.waitForLoadState("domcontentloaded").catch(() => {});
  return true;
}

/**
 * The grand total on the payment page, before the hold is submitted. Lines
 * such as "Total Payable: 231,000 NGN", "Flights Total 231000 NGN" or
 * "Total NGN 231,000.00"; the largest total wins, since the grand total is
 * never smaller than a fare or tax subtotal.
 */
export function readPageTotal(text: string): number | null {
  const amounts: number[] = [];
  const patterns = [
    /total[^\n\d]{0,40}?([\d,]+(?:\.\d{1,2})?)\s*NGN/gi,
    /total[^\n\d]{0,40}?NGN\s*([\d,]+(?:\.\d{1,2})?)/gi,
    /amount outstanding[^\n\d]{0,20}?([\d,]+(?:\.\d{1,2})?)/gi,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n >= 1000) amounts.push(n);
    }
  }
  return amounts.length ? Math.max(...amounts) : null;
}

function parseConfirmation(raw: string, screenshot: Buffer | null, fareAmountFallback?: number): BookOnHoldResult {
  // VARS confirmation pages show the PNR as a short, standalone
  // alphanumeric code near "Manage My Booking" — same pattern documented
  // in the XEJET SOP screenshots for this shared platform (e.g.
  // "AAPR6Z"). Best-effort regex; `raw` is always returned in full so a
  // failed match is still diagnosable rather than a silent black box.
  const pnrMatch = raw.match(/\b([A-Z0-9]{5,8})\b(?=\s*(?:\n|$|\s{2,}))/);
  const holdMatch = raw.match(/held until\s+([0-9A-Za-z: ]+?)(?:\s*\(|\.|$)/i);
  // "Total Payable: X NGN" is confirmed on the actual PAYMENT page
  // (mmbpayment.aspx) but NOT reliably present with that exact wording on
  // the HOLD's own confirmation page — a couple of broader phrasings are
  // tried too before falling back to the fare amount actually read from
  // the fare-selection step's DOM (data-original-amount), which is real
  // captured data rather than a guess, so the amount is never silently
  // blank just because this page's wording doesn't match "Total Payable".
  const totalMatch =
    raw.match(/Total Payable:?\s*([\d,]+)\s*([A-Z]{3})/i) ??
    raw.match(/Amount outstanding:?\s*([\d,]+)\s*([A-Z]{3})/i) ??
    raw.match(/Flights? Total:?\s*([\d,]+)\s*([A-Z]{3})/i);

  const totalPayable = totalMatch ? parseFloat(totalMatch[1].replace(/,/g, "")) : (fareAmountFallback ?? null);
  const currency = totalMatch ? totalMatch[2].toUpperCase() : fareAmountFallback != null ? "NGN" : null;

  return {
    pnr: pnrMatch ? pnrMatch[1] : null,
    holdExpiresAt: holdMatch ? holdMatch[1].trim() : null,
    totalPayable,
    currency,
    raw,
    screenshot,
  };
}

/**
 * The hold picture cut to what matters (TDIS team, 2026-12-13): from the
 * "TTL Payment Instructions" box (booking reference and hold time) down to
 * the last passenger under the flight, dropping the "Pay Now" box and the
 * long "Manage My Booking" paragraph. The whole page when either end can't
 * be found.
 */
/** Blanks every amount on the page ("NGN 98,000.00", "₦98,000", "98,000.00") before a picture. */
export async function hideAmounts(page: import("playwright").Page): Promise<void> {
  await page.evaluate(() => {
    const money = /(?:NGN|₦)\s?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{4,}\.\d{2}\b/g;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent ?? "";
      if (money.test(t)) n.textContent = t.replace(money, "");
      money.lastIndex = 0;
    }
    for (const el of Array.from(document.querySelectorAll<HTMLInputElement>("input"))) {
      if (money.test(el.value)) el.value = "";
      money.lastIndex = 0;
    }
  }).catch(() => {});
}

/**
 * The hold picture: the whole Manage My Booking page in the phone layout, from
 * the airline's logo to the end, nothing cropped (TDIS, 2026-12-24).
 */
export async function wholePagePicture(page: import("playwright").Page, hidePrice = false): Promise<Buffer> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  // The page is a little wider than the phone: widened to fit, so no edge is cut.
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  if (width > 390 && width <= 600) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(200);
  }
  if (hidePrice) await hideAmounts(page);
  return page.screenshot({ fullPage: true });
}

/** Only when Manage My Booking gave no picture: the hold details on the agent's own page. */
export async function holdPicture(page: import("playwright").Page, hidePrice = false): Promise<Buffer> {
  if (hidePrice) await hideAmounts(page);
  const box = await page.evaluate(() => {
    const leaves = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter(
      (el) => el.offsetParent !== null && el.children.length === 0 && (el.textContent ?? "").trim()
    );
    const ttl = leaves.find((el) => /ttl payment instructions/i.test(el.textContent ?? ""));
    const mmb = leaves.find((el) => /^manage my booking$/i.test((el.textContent ?? "").trim()));
    const startEl = mmb ?? ttl;
    if (!startEl) return null;
    // The start's own box: walk up while the parent adds nothing above it.
    let topEl: HTMLElement = startEl;
    while (topEl.parentElement && topEl.parentElement !== document.body) {
      const p = topEl.parentElement;
      if (p.getBoundingClientRect().top < topEl.getBoundingClientRect().top - 24) break;
      topEl = p;
    }
    // Each passenger row ends in "No Ticket" / "Not Checked IN" (text
    // nodes, since a row can be "Adult<br>Not Checked IN" in one element).
    const bottoms: number[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!/^(no ticket|not checked in|checked in|ticketed)$/i.test((n.textContent ?? "").trim())) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      const rect = r.getBoundingClientRect();
      if (rect.height) bottoms.push(rect.bottom);
    }
    if (!bottoms.length) return null;
    const top = topEl.getBoundingClientRect().top;
    const bottom = Math.max(...bottoms);
    if (bottom - top < 120) return null;
    return { y: Math.max(0, top + window.scrollY - 8), height: bottom - top + 28, width: document.documentElement.clientWidth };
  });
  if (!box) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: { x: 0, y: box.y, width: box.width, height: box.height } });
}
