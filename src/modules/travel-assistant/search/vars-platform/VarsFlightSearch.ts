import { chromium, type Browser, type Page } from "playwright";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../core/types";
import { withBrowserSlot } from "../browserSlots";

// Shared automation for airlines running the VARS booking engine
// (booking.<airline>.com/.../CustomerPanels/requirementsBS.aspx ->
// .../b/FlightCal.aspx). Confirmed identical DOM/CSS structure across
// Enugu Air and United Nigeria — same white-label platform, different
// skin. Each airline module is a thin wrapper supplying its own
// requirements URL and display label.

// The date strip only ever pages forward from "today" in ~4-7 day jumps, so this
// is generous enough for any realistic search horizon without looping forever
// if a date is unreachable (e.g. no schedule that far out).
const MAX_DAY_FORWARD_CLICKS = 60;

// Backstop against the caller (a Vercel function with a 60s hard ceiling —
// confirmed live via a production 504 with "Task timed out after 60
// seconds" on /api/assistant/quote) getting killed with zero response. Each
// forward-page attempt can legitimately wait up to 5s for its debounced
// postback (see below) — 60 attempts x 5s would be 300s worst case, so
// MAX_DAY_FORWARD_CLICKS alone doesn't bound wall-clock time. This deadline
// does: it comfortably covers the observed happy path (a real date 5 days
// out resolved in one ~5-12s forward-page attempt) while guaranteeing this
// function fails fast, well inside the 60s budget, for a date genuinely
// beyond an airline's published schedule.
// Raised from 15000 (2026-08-08, live failure): United LOS-ABV 31 Aug —
// 23 days out — hit the OLD deadline after exactly 6 forward-page attempts,
// genuinely still mid-navigation (not overshot — the overshoot check above
// this never triggered), not stuck. A date 3+ weeks out is an entirely
// normal advance booking, not an edge case; the old 15s budget was
// calibrated against a same-week example and never accounted for it.
// Left as headroom below 60s: the forward-paging phase this deadline bounds
// is followed by up to 3 target-tab click attempts (12s + 6s + 6s = 24s
// worst case — see navigateToDate), plus ~11-13s of surrounding
// form-fill/submit/extraction overhead (measured live) — 20s + 24s + 13s ≈
// 57s, keeping real (if now slimmer) margin under the 60s ceiling for
// network jitter and connector-service cold starts. Reliably reaching
// dates a month+ out would need a structural change (async/job-based
// search rather than one synchronous HTTP call under a hard wall-clock
// ceiling) — this bump narrows the gap without pretending to close it
// entirely; see the honest give-up message below for what happens if a
// request still doesn't fit.
const DATE_NAVIGATION_DEADLINE_MS = 20000;

// Rano Air's single-day-step widget (see hasDayTabs check in
// navigateToDate) has no separate target-click retry phase afterward — the
// budget that path spends on retries (~24s), this one spends on stepping
// itself instead, for the same overall ~52s design target under the 60s
// Vercel ceiling. Confirmed live: a single forward step takes ~5-7s
// including its postback wait, so this covers a realistic near-term
// booking date (up to roughly a week out) without ever risking the
// function's own hard timeout.
const SINGLE_STEP_DATE_NAVIGATION_DEADLINE_MS = 35000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Resource types that never affect the booking data we scrape — blocking
// them cuts real network/render time per search (measured meaningfully
// faster in profiling: fewer requests waiting on images/fonts/analytics
// that the page loads regardless of whether anyone can see them).
const BLOCKED_RESOURCE_TYPES = new Set(["image", "font", "media"]);
const BLOCKED_HOST_PATTERNS = [
  "google-analytics.com",
  "googletagmanager.com",
  "doubleclick.net",
  "facebook.net",
  "facebook.com",
  "hotjar.com",
  "clarity.ms",
  "bing.com",
];

export interface VarsAirlineConfig {
  logTag: string;
  requirementsUrl: string;
  airlineLabel: string;
}

// One Chromium process per connector-service instance, reused across every
// search — launching a fresh browser per request was real, measurable
// overhead (process startup) on top of the actual page work. Each search
// still gets its own isolated context (cookies/session), just not its own
// OS process. If the shared process dies (crash, manual kill, etc.) the
// next search transparently relaunches it.
let sharedBrowser: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) return sharedBrowser;
  sharedBrowser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  sharedBrowser.on("disconnected", () => {
    sharedBrowser = null;
  });
  return sharedBrowser;
}

// Each search opens a browser tab, so it waits its turn in the browser queue
// (browserSlots.ts) instead of overloading the connector's memory.
export function searchVarsPlatformFlights(query: FlightSearchQuery, config: VarsAirlineConfig): Promise<FlightSearchResult> {
  return withBrowserSlot(`${config.logTag} ${query.origin}-${query.destination} ${query.date}`, () => runVarsSearch(query, config));
}

async function runVarsSearch(
  query: FlightSearchQuery,
  config: VarsAirlineConfig
): Promise<FlightSearchResult> {
  const { logTag, requirementsUrl, airlineLabel } = config;
  const timings: Record<string, number> = {};
  const t0 = Date.now();
  let lastMark = t0;
  const mark = (stage: string) => {
    const now = Date.now();
    timings[stage] = now - lastMark;
    lastMark = now;
  };

  const browser = await getBrowser();
  mark("browserAcquire");

  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  context.on("dialog", (dialog) => {
    console.log(`[${logTag}] DIALOG appeared: "${dialog.message()}" - dismissing`);
    dialog.dismiss().catch(() => {});
  });

  await context.route("**/*", (route) => {
    const req = route.request();
    if (BLOCKED_RESOURCE_TYPES.has(req.resourceType())) return route.abort();
    if (BLOCKED_HOST_PATTERNS.some((host) => req.url().includes(host))) return route.abort();
    return route.continue();
  });

  try {
    const page = await context.newPage();

    console.log(`[${logTag}] navigating to requirements form`);
    await page.goto(requirementsUrl, { waitUntil: "domcontentloaded" });
    mark("navigateToForm");

    console.log(`[${logTag}] selecting origin: ${query.origin}`);
    // Same fail-fast reasoning as the destination check below: calling
    // selectOption() directly on a value the <select> never offers makes
    // Playwright's actionability retry blindly burn its full ~30s timeout
    // (confirmed on real traffic: XeJet only flies LOS<->ABV, so a KAN
    // origin request hung for 31s before failing with an opaque timeout).
    const originFound = await page
      .locator("#Origin")
      .locator(`option[value="${query.origin}"]`)
      .waitFor({ state: "attached", timeout: 8000 })
      .then(() => true)
      .catch(() => false);

    if (!originFound) {
      const availableOrigins = await page
        .locator("#Origin option")
        .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
      throw new Error(
        `${airlineLabel} doesn't fly from ${query.origin} (origins offered: ${availableOrigins.join(", ") || "none"})`
      );
    }

    await page.locator("#Origin").selectOption(query.origin);

    // Destination options are repopulated by the origin's change handler, so
    // wait for the target option to actually exist before selecting it.
    // state: "attached" (DOM presence), NOT the default "visible" — a
    // native <option> inside a <select> never reports as visible under
    // Playwright's layout-based check (no bounding box; the OS renders the
    // dropdown outside page layout), so the default was unconditionally
    // eating the full 15s timeout on every single search, across every
    // airline sharing this module. Confirmed via real timing logs: this
    // one line was ~60% of total search time.
    const destinationFound = await page
      .locator("#Destination")
      .locator(`option[value="${query.destination}"]`)
      .waitFor({ state: "attached", timeout: 8000 })
      .then(() => true)
      .catch(() => false);

    if (!destinationFound) {
      // Fail fast and clearly instead of calling selectOption() on a value
      // that will never exist — Playwright's own internal actionability
      // retry for that blindly burns its full default 30s timeout before
      // giving up. Confirmed on real traffic: XeJet only flies LOS<->ABV,
      // so a KAN destination request took 46s to fail with an opaque
      // Playwright timeout instead of ~8s with a clear "not offered" error.
      const availableDestinations = await page
        .locator("#Destination option")
        .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
      throw new Error(
        `${airlineLabel} doesn't fly ${query.origin} to ${query.destination} (destinations offered from ${query.origin}: ${availableDestinations.join(", ") || "none"})`
      );
    }

    console.log(`[${logTag}] selecting destination: ${query.destination}`);
    await page.locator("#Destination").selectOption(query.destination);

    console.log(`[${logTag}] forcing One Way mode`);
    // The "One Way" control is a Bootstrap .btn-check radio; clicking it via
    // pixel/label coordinates was flaky, but forcing the underlying input's
    // state and dispatching the events its handlers listen for works reliably.
    await page.locator("#ReturnTrip2").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new Event("click", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // Put the travel date into the form itself, so the results page opens on
    // that day (checked live on XeJet, 2026-12-04: 18 Dec opened directly).
    // Before this, the form always searched from today and the code paged
    // the date strip forward — the step behind most "No forward control
    // left" / "Gave up navigating" failures when the site was slow.
    const formDate = toFormDate(query.date);
    await page
      .evaluate((value) => {
        for (const id of ["departuredate", "returndate"]) {
          const input = document.getElementById(id) as HTMLInputElement | null;
          if (!input) continue;
          input.value = value;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }, formDate)
      .catch((err) => console.warn(`[${logTag}] couldn't set departure date ${formDate}:`, err));
    mark("fillForm");

    console.log(`[${logTag}] submitting search for ${formDate}`);
    // Wait for the results page's HTML, not its full "load" event: under
    // load (a round trip's 8 searches at once) the page's slow images and
    // scripts kept "load" from firing within 20s though the flight list was
    // already there (2026-12-10, every VARS airline at once).
    await Promise.all([
      page.waitForURL(/FlightCal\.aspx/i, { timeout: 30000, waitUntil: "commit" }),
      page.locator("#submitButton").evaluate((el) => (el as HTMLButtonElement).click()),
    ]);
    // 40s (TDIS, 2026-12-23): United's results page once took over 20s
    // while the site was slow, and the booking failed.
    await page.waitForLoadState("domcontentloaded", { timeout: 40000 });
    console.log(`[${logTag}] landed on ${page.url()}`);
    mark("submitAndLoadResults");

    await navigateToDate(page, query.date, logTag);
    mark("dateNavigation");

    const options = await extractFlightOptions(page, query.date, airlineLabel, logTag);
    mark("extraction");

    const totalMs = Date.now() - t0;
    console.log(`[${logTag}] TIMING total=${totalMs}ms ${JSON.stringify(timings)}`);

    return { query, options, searchedAt: new Date().toISOString() };
  } finally {
    await context.close().catch(() => {});
  }
}

async function navigateToDate(page: Page, targetDateISO: string, logTag: string): Promise<void> {
  const targetLabel = toDayTabLabel(targetDateISO);

  // The form already asked for this date, so the listing normally opens on
  // it. Wait briefly for that before falling back to the date strip.
  const targetDayMonth = targetLabel.replace(/\s+\d{4}$/, "");
  const openedOnDate = await page
    .waitForFunction(
      (needle) => (document.querySelector(".tab-pane.active .flt-panel")?.textContent ?? "").includes(needle),
      targetDayMonth,
      { timeout: 6000 }
    )
    .then(() => true)
    .catch(() => false);
  if (openedOnDate) {
    console.log(`[${logTag}] results opened on ${targetLabel}`);
    return;
  }

  const deadline = Date.now() + DATE_NAVIGATION_DEADLINE_MS;

  // Confirmed live: Rano Air's FlightCal.aspx uses a completely different
  // date-navigation widget from Enugu/United — no "a.dayTab" strip of
  // individually-clickable dates at all (a locator wait against a
  // nonexistent "a.dayTab" hung for the full 30s default timeout in a
  // diagnostic run). Instead there's just a single Forward/Back arrow pair
  // that steps one day at a time, with no way to jump directly to a named
  // date. Detect which widget this deployment actually has, once, rather
  // than assuming the tab-strip shape everywhere.
  const hasDayTabs = (await page.locator("a.dayTab").count().catch(() => 0)) > 0;
  if (!hasDayTabs) {
    // Single-day steps (confirmed live: ~5-7s each including the postback
    // wait) need more wall-clock budget than the tab-strip path's forward
    // paging — a tab-strip jump can reveal several days per click, this
    // reveals exactly one. But this path also has no separate target-click
    // retry phase afterward (the loop below returns the instant the
    // content matches), so the ~24s that path spends on retries is budget
    // this one can spend on stepping instead — same overall ~52s design
    // target from the caller's function-timeout headroom, spent
    // differently.
    const singleStepDeadline = Date.now() + SINGLE_STEP_DATE_NAVIGATION_DEADLINE_MS;
    return navigateToDateBySingleStepForward(page, targetLabel, singleStepDeadline, logTag);
  }

  for (let i = 0; i < MAX_DAY_FORWARD_CLICKS; i++) {
    if (Date.now() > deadline) {
      // Diagnostic dump — this deadline has always been hit after a
      // genuinely stuck forward-click before (silently producing zero
      // real progress across every attempt), so capture exactly what the
      // tab strip actually shows right now rather than guessing blind on
      // the next live run: every visible day-tab label (reveals a
      // label-format mismatch against toDayTabLabel's output, if that's
      // the real cause) and whether the forward control itself is present/
      // visible/enabled (reveals a stuck/disabled control instead).
      const diagnostic = await page
        .evaluate(() => {
          const tabs = Array.from(document.querySelectorAll("a.dayTab")).map((el) => el.getAttribute("data-newday"));
          const forward = document.querySelector("button.dayForward:not(.hidden-lg)") as HTMLButtonElement | null;
          return {
            url: window.location.href,
            visibleDayTabs: tabs,
            forwardControl: forward
              ? { visible: forward.offsetParent !== null, disabled: forward.disabled, classes: forward.className }
              : null,
          };
        })
        .catch((err) => ({ evaluateError: String(err) }));
      console.error(`DIAGNOSTIC [${logTag}] date-navigation deadline hit — state: ${JSON.stringify(diagnostic)}`);
      // Distinguish "genuinely still making progress toward a far-out date,
      // just ran out of wall-clock budget" from "actually stuck" (a real
      // code/portal bug) — the former is a normal advance-booking request
      // that this single synchronous call structurally can't always finish
      // in time, and deserves an honest, actionable message rather than
      // one that reads like a bug report to the person waiting on it.
      const lastVisible = (diagnostic as { visibleDayTabs?: (string | null)[] }).visibleDayTabs
        ?.map((d) => (d ? parseDayTabLabel(d) : null))
        .filter((d): d is Date => d !== null)
        .reduce((max, d) => (d > max ? d : max), new Date(0));
      const targetDateForMessage = parseDayTabLabel(targetLabel);
      const stillProgressing = lastVisible && targetDateForMessage && lastVisible.getTime() < targetDateForMessage.getTime() && lastVisible.getTime() > 0;
      throw new Error(
        stillProgressing
          ? `Couldn't finish checking "${targetLabel}" in time — that's far enough out that this one lookup ran out of time before reaching it (got as far as ${diagnostic && (diagnostic as { visibleDayTabs?: (string | null)[] }).visibleDayTabs?.slice(-1)[0]}). Try again, or ask for a date a bit closer to today.`
          : `Gave up navigating to date tab "${targetLabel}" after ${DATE_NAVIGATION_DEADLINE_MS}ms (${i} forward-page attempts) — bailing out early to stay inside the caller's function timeout`
      );
    }
    const tab = page.locator(`a.dayTab[data-newday="${targetLabel}"]`);
    if ((await tab.count().catch(() => 0)) > 0) {
      console.log(`[${logTag}] found date tab for ${targetLabel}, selecting`);
      // Same async-postback lag as the forward-page control below, and
      // confirmed live to be genuinely slow here (12s+ in one observed
      // run) — a fixed 800ms sleep, and even an 8s wait for the tab's
      // "tab-active" class, both returned before the flight listing
      // itself had actually re-rendered, so extraction silently read the
      // PREVIOUS date's flights.
      //
      // A plain "did the content change at all" check (an earlier version
      // of this fix) is NOT sufficient — confirmed live and reproduced
      // twice against Enugu Air: the panel's content can visibly change
      // (satisfying a diff check) while still displaying the PREVIOUS
      // date's flights, because an earlier in-flight postback for the old
      // date can resolve and overwrite the DOM after the new request
      // started, clobbering it back to stale-but-different content. Wait
      // instead for the panel to contain the target day/month text itself
      // (e.g. "31 Jul", matching the format flight rows actually render —
      // see extractFlightOptions' parseResultRow), and scope to the same
      // ".tab-pane.active .flt-panel" the rest of this module reads from,
      // not an unscoped ".flt-panel" that could match a different tab's
      // (possibly hidden, never-updating) panel.
      // A stale in-flight postback can clobber the DOM right after landing,
      // right back to the previous date's content — confirmed live
      // (reproduced 3x against Enugu Air) that a single click-and-wait can
      // still end up showing the previous date even with the content-match
      // check above. Re-click up to twice more if that happens; each retry
      // gets a shorter window since it's recovering from a known bad state
      // rather than waiting out a first-time postback.
      const dayMonth = targetLabel.replace(/\s+\d{4}$/, ""); // "31 Jul 2026" -> "31 Jul"
      let landed = false;
      for (let attempt = 0; attempt < 3 && !landed; attempt++) {
        await tab.first().evaluate((el) => (el as HTMLElement).click());
        landed = await page
          .waitForFunction(
            (needle) => (document.querySelector(".tab-pane.active .flt-panel")?.textContent ?? "").includes(needle),
            dayMonth,
            { timeout: attempt === 0 ? 12000 : 6000 }
          )
          .then(() => true)
          .catch(() => false);
        if (!landed) console.log(`[${logTag}] tab "${targetLabel}" didn't stick (attempt ${attempt + 1}/3), retrying`);
      }
      if (!landed) {
        throw new Error(
          `Clicked date tab "${targetLabel}" 3x but the flight listing never showed "${dayMonth}" — would have silently booked/searched the wrong date`
        );
      }
      return;
    }

    console.log(`[${logTag}] "${targetLabel}" not visible yet, paging forward (attempt ${i + 1})`);
    const forwardArrow = page.locator("button.dayForward:not(.hidden-lg)").first();
    if ((await forwardArrow.count().catch(() => 0)) === 0) {
      throw new Error(
        `No forward control left to reach "${targetLabel}" — this airline's schedule may not extend that far out`
      );
    }

    // Confirmed via a real run (United Nigeria): this control debounces or
    // cancels its own in-flight update if clicked again before the
    // previous click's async postback actually finishes — three rapid
    // clicks on a fixed 800ms sleep each landed mid-flight and produced NO
    // visible change in the tab strip at all, then a fourth click (given
    // time to settle) suddenly revealed several additional days at once.
    // Wait for the currently-last tab's date to actually change before
    // treating this click as done, instead of trusting a fixed sleep —
    // that mismatch was silently burning through attempts without ever
    // registering real progress, and in one observed case exhausted all
    // 60 without ever reaching the target date.
    const lastTabBefore = await page.locator("a.dayTab").last().getAttribute("data-newday").catch(() => null);
    const tabCountBefore = await page.locator("a.dayTab").count().catch(() => -1);
    console.log(`[${logTag}] attempt ${i + 1}: before click — url=${page.url()} tabCount=${tabCountBefore} lastTab=${lastTabBefore}`);
    await forwardArrow.evaluate((el) => (el as HTMLElement).click());
    const changed = await page
      .waitForFunction(
        (prev) => {
          const tabs = document.querySelectorAll("a.dayTab");
          const last = tabs[tabs.length - 1];
          return !!last && last.getAttribute("data-newday") !== prev;
        },
        lastTabBefore,
        { timeout: 5000 }
      )
      .then(() => true)
      .catch(() => false);
    // Per-attempt visibility into exactly when/if the page state collapses
    // (URL losing its outboundroute query string, tab count dropping to
    // zero) — added after a live run where the FINAL diagnostic showed a
    // blank flightCal.aspx with no tabs and no forward control, but with no
    // way to tell which of the several attempts actually caused it.
    const tabCountAfter = await page.locator("a.dayTab").count().catch(() => -1);
    console.log(`[${logTag}] attempt ${i + 1}: after click — changed=${changed} url=${page.url()} tabCount=${tabCountAfter}`);

    // The tab strip only ever slides forward — once every currently visible
    // date is past the target, it can never come back into view. Confirmed
    // live (Rano, SKO->ABV, target "09 Aug 2026", a Sunday): the strip
    // jumped straight from a window ending "10 Aug 2026" to one ending "14
    // Aug 2026" without the target ever appearing (this route apparently
    // doesn't operate that day), then burned the rest of its 15s budget
    // clicking forward 12 more times before giving up with a generic
    // "gave up navigating" error — actively misleading, since it reads like
    // a code/timing bug rather than "no flight this day". Detecting the
    // overshoot immediately instead saves that wasted budget and reports
    // the real reason, with the next actually-available date.
    const targetDate = parseDayTabLabel(targetLabel);
    if (targetDate) {
      const visibleDates = await page
        .evaluate(() => Array.from(document.querySelectorAll("a.dayTab")).map((el) => el.getAttribute("data-newday")))
        .catch(() => [] as (string | null)[]);
      const parsedVisible = visibleDates.map((d) => (d ? parseDayTabLabel(d) : null)).filter((d): d is Date => d !== null);
      if (parsedVisible.length > 0 && parsedVisible.every((d) => d.getTime() > targetDate.getTime())) {
        const nextAvailable = parsedVisible.reduce((min, d) => (d < min ? d : min));
        const nextAvailableLabel = `${String(nextAvailable.getDate()).padStart(2, "0")} ${MONTHS[nextAvailable.getMonth()]} ${nextAvailable.getFullYear()}`;
        throw new Error(`No flight scheduled for ${targetLabel} on this route — the next available date is ${nextAvailableLabel}`);
      }
    }
  }

  // Reaching here after the fix above is genuinely abnormal (a real page
  // change, or a route with no schedule that far out) — silently
  // returning flight options for whatever date happened to be selected
  // instead would mean a caller (chat search, and now the booking
  // disambiguation flow that feeds a real booking) could act on the wrong
  // date without ever being told. Fail loud instead.
  throw new Error(`Could not find date tab "${targetLabel}" after ${MAX_DAY_FORWARD_CLICKS} forward-page attempts`);
}

// Rano Air's date-navigation widget (see hasDayTabs check above): no
// clickable list of dates, just a Forward/Back arrow pair that steps one
// day at a time. There's nothing to "find and click" — just keep stepping
// forward, checking the flight panel's content for the target day/month
// after each step, until it shows up or the deadline is hit. Same
// content-match check (not a bare diff) as the tab-strip path above, for
// the same reason: a stale in-flight postback could otherwise clobber the
// panel back to content that merely LOOKS different without actually being
// the target date.
async function navigateToDateBySingleStepForward(
  page: Page,
  targetLabel: string,
  deadline: number,
  logTag: string
): Promise<void> {
  const dayMonth = targetLabel.replace(/\s+\d{4}$/, ""); // "31 Jul 2026" -> "31 Jul"

  for (let i = 0; i < MAX_DAY_FORWARD_CLICKS; i++) {
    // Explicit short timeout — .textContent() otherwise waits its full
    // ~30s default for the element to attach, which on an early iteration
    // (before the panel exists at all, or between forward-postbacks) would
    // silently burn almost the entire wall-clock deadline on ONE check,
    // leaving zero budget for any actual forward click. Confirmed live:
    // without this, the very first check alone exhausted the deadline and
    // the function gave up having made 0 forward steps.
    const alreadyThere = await page
      .locator(".tab-pane.active .flt-panel")
      .first()
      .textContent({ timeout: 2000 })
      .then((t) => (t ?? "").includes(dayMonth))
      .catch(() => false);
    if (alreadyThere) {
      console.log(`[${logTag}] already showing "${dayMonth}"`);
      return;
    }

    if (Date.now() > deadline) {
      throw new Error(
        `Gave up single-stepping to "${targetLabel}" after ${SINGLE_STEP_DATE_NAVIGATION_DEADLINE_MS}ms (${i} forward steps) — bailing out early to stay inside the caller's function timeout`
      );
    }

    const forwardArrow = page.locator("button.dayForward:not(.hidden-lg)").first();
    if ((await forwardArrow.count().catch(() => 0)) === 0) {
      throw new Error(
        `No forward control left to reach "${targetLabel}" — this airline's schedule may not extend that far out`
      );
    }

    console.log(`[${logTag}] "${dayMonth}" not showing yet, stepping forward one day (attempt ${i + 1})`);
    await forwardArrow.evaluate((el) => (el as HTMLElement).click());
    await page
      .waitForFunction(
        (needle) => (document.querySelector(".tab-pane.active .flt-panel")?.textContent ?? "").includes(needle),
        dayMonth,
        { timeout: 5000 }
      )
      .catch(() => {
        /* not there yet after this single step — normal when the target is
           more than one day out; the loop's top-of-iteration check
           re-verifies from scratch on the next pass regardless */
      });
  }

  throw new Error(`Could not reach "${targetLabel}" after ${MAX_DAY_FORWARD_CLICKS} single-day forward steps`);
}

// "2026-12-05" -> "05-Dec-2026", the format the search form's own date
// fields use on all four VARS sites (Enugu, United, XeJet, Rano).
function toFormDate(dateISO: string): string {
  const [y, m, d] = dateISO.split("-");
  return `${d}-${MONTHS[parseInt(m, 10) - 1]}-${y}`;
}

function toDayTabLabel(dateISO: string): string {
  const d = new Date(dateISO + "T00:00:00");
  // Zero-padded day — confirmed live the portal's own data-newday attribute
  // renders "04 Aug 2026", "08 Aug 2026" etc. (padded), not "4 Aug 2026".
  // An unpadded label here silently never matches any single-digit day
  // (1st-9th of the month) — the exact-string selector below just never
  // finds it, forcing endless forward-paging that then runs into the
  // widget's own multi-day-per-click jump and overshoots the target for
  // good, with no way back. Confirmed live via a real run against Enugu Air.
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// Inverse of toDayTabLabel, for comparing tab dates against the target —
// lets date-navigation detect when it has paged PAST the target without
// ever finding it (see the overshoot check in the tab-strip loop below).
function parseDayTabLabel(label: string): Date | null {
  const match = label.match(/^(\d{2}) (\w{3}) (\d{4})$/);
  if (!match) return null;
  const monthIndex = MONTHS.indexOf(match[2]);
  if (monthIndex === -1) return null;
  return new Date(parseInt(match[3], 10), monthIndex, parseInt(match[1], 10));
}

async function extractFlightOptions(
  page: Page,
  requestedDate: string,
  airlineLabel: string,
  logTag: string
): Promise<FlightOption[]> {
  const panels = page.locator(".tab-pane.active .flt-panel");
  const count = await panels.count().catch(() => 0);

  if (count === 0) {
    const bodyText = await page.locator("body").innerText().catch(() => "<failed to read>");
    console.log(`DIAGNOSTIC [${logTag}]: no flight panels found. Visible page text (first 2000 chars):`);
    console.log(bodyText.slice(0, 2000));
    return [];
  }

  const options: FlightOption[] = [];

  for (let i = 0; i < count; i++) {
    const panel = panels.nth(i);
    const parsed = await panel.evaluate((panelEl) => {
      // Deliberately inlined rather than a local helper function — a named
      // function expression nested inside a page.evaluate() callback can
      // get an esbuild "__name" helper call injected into it when compiled
      // by an esbuild-based runtime (confirmed live via tsx: "__name is not
      // defined" once this function's source is shipped into the browser
      // and executed there, where that Node-side helper doesn't exist).
      // Inlining avoids the pattern entirely rather than depending on a
      // specific bundler's transform behavior not doing this.
      const el = panelEl as HTMLElement;

      const departureTime = el.querySelector(".cal-Depart-time .time")?.textContent?.trim() ?? null;
      const arrivalTime = el.querySelector(".cal-Arrive-time .time")?.textContent?.trim() ?? null;
      const durationText = el.querySelector(".flightDuration")?.textContent?.trim() ?? null;
      const flightNumber = el.querySelector(".flightnumber")?.textContent?.trim() ?? null;

      const durationMatch = durationText ? durationText.match(/(\d+)h\s*(\d+)m/) : null;
      const durationMinutes = durationMatch
        ? parseInt(durationMatch[1], 10) * 60 + parseInt(durationMatch[2], 10)
        : null;

      const classCards = Array.from(el.querySelectorAll('[class*="classband-panel"]'));
      const fareClasses = classCards.map((card) => {
        const name = card.getAttribute("data-classband") ?? card.querySelector(".class-band-name")?.textContent?.trim() ?? "Unknown";

        const priceEl = card.querySelector("[data-original-amount]");
        const rawAmount = priceEl?.getAttribute("data-original-amount") ?? null;
        const fare = rawAmount ? parseFloat(rawAmount) : null;
        const currency = (priceEl?.getAttribute("data-original-currency") || "ngn").toUpperCase();

        const cardText = card.textContent ?? "";
        const soldOut = !!card.querySelector(".seats-none") || /sold out/i.test(cardText);
        const seatsMatch = card.querySelector(".seats-count")?.textContent?.match(/(\d+)/) ?? null;
        const seatsLeft = seatsMatch ? parseInt(seatsMatch[1], 10) : null;

        const popoverHtml = card.querySelector(".help-tip")?.getAttribute("data-content") ?? "";
        const tmp = document.createElement("div");
        tmp.innerHTML = popoverHtml;
        const policyItems = Array.from(tmp.querySelectorAll("li")).map((li) => li.textContent?.trim() ?? "");
        const refundPolicy = policyItems.find((t) => /refund/i.test(t)) ?? null;
        const baggage = policyItems.find((t) => /baggage/i.test(t)) ?? null;

        return {
          name,
          fare: fare != null && !Number.isNaN(fare) ? fare : null,
          currency,
          soldOut,
          seatsLeft,
          refundPolicy,
          baggage,
        };
      });

      const availableFares = fareClasses.filter((f) => !f.soldOut && f.fare != null).map((f) => f.fare as number);
      const cheapestFare = availableFares.length > 0 ? Math.min(...availableFares) : null;

      const raw = el.textContent?.replace(/\s+/g, " ").trim().slice(0, 500) ?? "";

      return {
        flightNumber,
        departureTime,
        arrivalTime,
        durationMinutes,
        cheapestFare,
        fareClasses,
        raw,
      };
    });

    const fareClasses: FareClassOption[] = parsed.fareClasses;

    options.push({
      airline: airlineLabel,
      flightNumber: parsed.flightNumber,
      departureTime: parsed.departureTime ?? "",
      arrivalTime: parsed.arrivalTime,
      date: requestedDate,
      durationMinutes: parsed.durationMinutes,
      fare: parsed.cheapestFare,
      currency: "NGN",
      seatStatus: parsed.cheapestFare == null ? "Sold out" : null,
      fareClasses,
      raw: parsed.raw,
    });
  }

  return options;
}
