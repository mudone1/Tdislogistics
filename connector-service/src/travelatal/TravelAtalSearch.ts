import { chromium, type Browser, type Page } from "playwright";
import type { FlightOption, FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";

// Automation for travelatal.com/flight-booking — used as the sole source
// for INTERNATIONAL flight search (see looksInternational() in
// ConversationOrchestrator.ts, which now routes here instead of Travelport).
// Domestic Nigerian routes still go through the VARS-platform connectors
// (Enugu/United/XeJet/Rano) and are untouched by this file.
//
// STATUS: results parsing below is built and verified against real captured
// HTML (a completed Lagos->Toronto round-trip search, a completed
// Lagos->San Francisco one-way search, and the "no flights match" empty
// state). Two interactions are NOT yet live-verified because their popup
// markup was never captured, and are marked NEEDS LIVE VERIFICATION below:
//   1. fillLocationField() — the origin/destination autocomplete dropdown
//   2. fillDepartureDate() — the calendar date picker
// Both have a best-effort generic implementation, but must be run once
// against the real site (or captured via Playwright codegen / an
// Inspect-element session) and adjusted before this goes into production.
// See the connector's own debug-screenshot convention (used elsewhere in
// this service) to capture what actually renders on first real run.

const SEARCH_URL = "https://www.travelatal.com/flight-booking";

// Same reasoning as VarsFlightSearch.ts: images/fonts/analytics never
// affect the data we scrape, and Tawk.to (live chat widget, visible in
// every captured page) is pure UI noise worth blocking too.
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
  "embed.tawk.to",
];

// One Chromium process reused across searches — see VarsFlightSearch.ts
// getBrowser() for the full reasoning (process-launch overhead is real and
// measurable; each search still gets its own isolated context).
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

// NEEDS LIVE VERIFICATION — the autocomplete dropdown's markup was never
// captured. What IS confirmed live: the input is
// `input[aria-label="Enter Origin"]` / `input[aria-label="Enter Destination"]`,
// plain type="text", and after a real search completes its `value` holds the
// 3-letter IATA code (e.g. "LOS", "YYZ", "SFO") rather than the city name —
// so typing a code and picking the matching suggestion is the right shape,
// this just guesses at the suggestion list's selector (role="option" is the
// most common pattern for this kind of widget, hence the fallback chain).
async function fillLocationField(page: Page, ariaLabel: string, iataCode: string): Promise<void> {
  const input = page.locator(`input[aria-label="${ariaLabel}"]`);
  await input.click();
  await input.fill(""); // clear any prefilled value first
  await input.type(iataCode, { delay: 40 });

  // Try a few plausible suggestion-list shapes in order; take whichever
  // resolves first. If none appear within the timeout, fall back to
  // pressing Enter — some widgets accept a raw typed code without a
  // dropdown pick, but this path is unverified.
  const suggestion = page
    .locator(`[role="option"]:has-text("${iataCode}")`)
    .or(page.locator(`li:has-text("${iataCode}")`))
    .or(page.locator(`div[class*="suggestion"]:has-text("${iataCode}")`))
    .or(page.locator(`div[class*="dropdown"]:has-text("${iataCode}")`))
    .first();

  const appeared = await suggestion.waitFor({ state: "visible", timeout: 4000 }).then(() => true).catch(() => false);
  if (appeared) {
    await suggestion.click();
  } else {
    console.log(`[TravelAtal] no autocomplete suggestion found for "${iataCode}" on ${ariaLabel} — falling back to Enter key (UNVERIFIED PATH)`);
    await input.press("Enter");
  }
}

// NEEDS LIVE VERIFICATION — the calendar popup's markup was never captured.
// Confirmed live: the field itself is a cursor-pointer div (not a native
// <input type="date">) showing "DD/MM/YY" as a placeholder and a formatted
// "16/09/2026" once set, so clicking it must open some calendar widget.
// This implementation clicks the field, then looks for a button/cell whose
// accessible name or text is the target day-of-month inside a visible
// calendar grid, preferring one tagged as the current month view. This is a
// generic best guess, not a confirmed selector.
async function fillDepartureDate(page: Page, isoDate: string): Promise<void> {
  const [year, month, day] = isoDate.split("-").map((s) => parseInt(s, 10));
  const targetDate = new Date(Date.UTC(year, month - 1, day));
  const dayLabel = String(day);

  // The two date fields ("Departure Date" text is a label above the value,
  // not part of the clickable value itself) — target the field by the
  // nearest preceding "Departure Date" label text, confirmed present live.
  const dateField = page
    .locator("div:has-text('Departure Date')")
    .locator("div.cursor-pointer")
    .first();
  await dateField.click();

  // Wait for some calendar grid to appear, then click the cell matching the
  // target day. Handles the common case where the picker opens already on
  // the right month (near-term dates); does not yet handle paging forward
  // across months for dates further out — add month-navigation (a "next
  // month" arrow click loop, same pattern as VarsFlightSearch.ts's day-tab
  // stepping) once the picker's real markup is known.
  const dayCell = page
    .getByRole("button", { name: dayLabel, exact: true })
    .or(page.locator(`[class*="calendar"] >> text="${dayLabel}"`))
    .first();

  const appeared = await dayCell.waitFor({ state: "visible", timeout: 4000 }).then(() => true).catch(() => false);
  if (!appeared) {
    throw new Error(
      `[TravelAtal] calendar day cell for ${isoDate} did not appear — date picker markup needs live capture (see fillDepartureDate NEEDS LIVE VERIFICATION note)`
    );
  }
  await dayCell.click();
  void targetDate; // reserved for month-paging once real markup is captured
}

// Parses one flight card (already expanded — see expandAllAirlineGroups)
// into a FlightOption. Structure confirmed live from both a round-trip
// result page (two legs, "Departure - City" / "Return - City") and a
// one-way result page (single "Departure - City" leg, wrapped in a plain
// div.mb-4 instead of the two-leg flex row).
async function parseFlightCard(cardHandle: import("playwright").ElementHandle, query: FlightSearchQuery): Promise<FlightOption | null> {
  const airline = await cardHandle.$eval("p.text-xs.font-medium.text-black", (el) => el.textContent?.trim() ?? "").catch(() => "");

  const priceText = await cardHandle
    .$eval("p.text-\\[\\#525151\\].font-medium, p:has(span:has-text('Total Pay'))", (el) => el.textContent ?? "")
    .catch(() => "");
  const fareMatch = priceText.replace(/[, ]/g, "").match(/([\d.]+)/);
  const fare = fareMatch ? Math.round(parseFloat(fareMatch[1])) : null;

  // First leg only (departure) — round-trip return-leg data is discarded
  // here since FlightOption (core/types.ts) models a single directional
  // flight, matching how every other connector in this codebase (VARS,
  // Travelport) already reports round-trips as two separate one-way
  // FlightOptions rather than a combined shape.
  const legBlock = await cardHandle.$("div.bg-\\[\\#EEEEEE\\]");
  if (!legBlock) return null;

  const times = await legBlock.$$eval("p.text-\\[\\#222222\\].font-medium.text-base", (els) => els.map((e) => e.textContent?.trim() ?? ""));
  const codes = await legBlock.$$eval("p.text-sm.text-\\[\\#525151\\]", (els) => els.map((e) => e.textContent?.trim() ?? ""));
  const smallTexts = await legBlock.$$eval("p.text-\\[10px\\].text-\\[\\#525151\\]", (els) => els.map((e) => e.innerHTML ?? ""));

  const departureTime = times[0] ?? "";
  const arrivalTime = times[1] ?? null;
  const flightNumber = smallTexts[0]?.trim() || null;
  const durationStopsRaw = smallTexts[1] ?? "";
  const durationMatch = durationStopsRaw.match(/(\d+)h(?:\s*(\d+)m)?/);
  const durationMinutes = durationMatch
    ? parseInt(durationMatch[1], 10) * 60 + (durationMatch[2] ? parseInt(durationMatch[2], 10) : 0)
    : null;

  return {
    airline: airline || "TravelAtal",
    flightNumber,
    departureTime,
    arrivalTime,
    date: query.date,
    durationMinutes,
    fare,
    currency: "NGN",
    seatStatus: null,
    fareClasses: [],
    raw: await cardHandle.evaluate((el) => (el as HTMLElement).outerHTML).catch(() => ""),
  };
}

// Each airline group on the results page shows only its first (cheapest)
// flight by default, with a "Show N more results for {airline}" button to
// expand the rest — confirmed live on both captured result pages. Click
// every one so the full result set is present in the DOM before parsing.
async function expandAllAirlineGroups(page: Page): Promise<void> {
  const maxRounds = 20; // generous ceiling; groups disappear as they're expanded
  for (let i = 0; i < maxRounds; i++) {
    const button = page.locator("button:has-text('Show') >> visible=true").first();
    const exists = await button.count().then((n) => n > 0).catch(() => false);
    if (!exists) break;
    await button.click().catch(() => {});
    await page.waitForTimeout(400); // let the expanded cards render
  }

  // Also page through "Load more" if present (confirmed live on the
  // one-way SFO results — a global pagination control below all airline
  // groups, distinct from the per-airline "Show N more" buttons above).
  for (let i = 0; i < maxRounds; i++) {
    const loadMore = page.locator("button:has-text('Load more')").first();
    const exists = await loadMore.count().then((n) => n > 0).catch(() => false);
    if (!exists) break;
    await loadMore.click().catch(() => {});
    await page.waitForTimeout(600);
  }
}

export async function searchTravelAtalFlights(query: FlightSearchQuery): Promise<FlightSearchResult> {
  const logTag = "TravelAtal";
  const browser = await getBrowser();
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

    console.log(`[${logTag}] navigating to ${SEARCH_URL}`);
    await page.goto(SEARCH_URL, { waitUntil: "domcontentloaded" });

    // Confirmed live: "One Way" is the default trip type on a fresh page
    // load — no toggle interaction needed for one-way searches, which is
    // all this connector currently supports (see travelatalAdapter.ts).

    console.log(`[${logTag}] filling origin: ${query.origin}`);
    await fillLocationField(page, "Enter Origin", query.origin);

    console.log(`[${logTag}] filling destination: ${query.destination}`);
    await fillLocationField(page, "Enter Destination", query.destination);

    console.log(`[${logTag}] setting departure date: ${query.date}`);
    await fillDepartureDate(page, query.date);

    console.log(`[${logTag}] submitting search`);
    await page.locator("button:has-text('Search Flight')").click();

    // Results render client-side after search; wait for either a results
    // heading or the confirmed "no flights match" empty state.
    await page
      .locator("text=/Flights Departing|No flights match your current filters/")
      .first()
      .waitFor({ state: "visible", timeout: 20000 });

    const noResults = await page.locator("text=No flights match your current filters").count();
    if (noResults > 0) {
      console.log(`[${logTag}] no flights found for ${query.origin}->${query.destination} on ${query.date}`);
      return { query, options: [], searchedAt: new Date().toISOString() };
    }

    await expandAllAirlineGroups(page);

    const cardHandles = await page.$$("div.bg-white.shadow-md.px-6.py-4");
    console.log(`[${logTag}] found ${cardHandles.length} flight cards`);

    const options: FlightOption[] = [];
    for (const handle of cardHandles) {
      const option = await parseFlightCard(handle, query).catch(() => null);
      if (option) options.push(option);
    }

    return { query, options, searchedAt: new Date().toISOString() };
  } finally {
    await context.close().catch(() => {});
  }
}
