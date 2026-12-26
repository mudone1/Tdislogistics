import { changeId, finishHeldChange, holdChange, loginKey, type Finish } from "../heldChange";
import { chromium, type BrowserContext, type Page } from "playwright";
import { airlineCodes } from "../../core/airportCodes";
import type { CabinName } from "../SeatsShortError";
import { SeatsShortError } from "../SeatsShortError";
import { pickLegToChange, type RescheduleRequest } from "../../../booking-desk/rescheduleRequest";
import {
  clickNext,
  dateParts,
  establishSession,
  fareCabin,
  selectCheapestFare,
  withCarriedSessionId,
  type BookOnHoldCredentials,
} from "./VarsBookOnHold";

// Rescheduling a ticket on the VARS agent portal (United, Enugu Air, XeJet,
// Rano Air), from a TDIS staff screen recording of United (2026-12-12):
//   Find Booking > Find Booking: "Basic Find PNR" box, Record Locator, Search
//   Change Flight: tick the flight to change, "Change"
//   Search: From / To (only if the route changes), Leaving date, Next
//   the flights for that day: the flight at the asked time, the cheapest open
//     fare in the ticket's own cabin, Next
//   Payment: "Total Payable: 984,000.00 NGN" and a Password box, Next
// With an amount to pay, the bot stops there: that page is the picture,
// "Kindly advise issuance", and staff take it from there. With nothing to
// pay, it stops too and the control room is asked Y/N (TDIS safety net);
// only after a Y is the whole thing run again with confirmFree, entering the
// staff member's password and clicking Next so the change goes through; the
// result page is the picture, with the money parts cut out.
//
// Not run against the live portal yet: the steps and words come from the
// recording; element ids are found by their visible text.

export interface VarsPortal {
  logTag: string;
  label: string;
  loginUrl: string;
  requirementsUrl: string;
}

export const VARS_PORTALS: Record<"UNITED" | "ENUGU" | "XEJET" | "RANO", VarsPortal> = {
  UNITED: {
    logTag: "united-reschedule",
    label: "United Nigeria",
    loginUrl: "https://booking.flyunitednigeria.com/VARS/Public/CustomerPanels/AgentLoginBS.aspx",
    requirementsUrl: "https://booking.flyunitednigeria.com/VARS/Public/b/agentSearch.aspx",
  },
  ENUGU: {
    logTag: "enugu-reschedule",
    label: "Enugu Air",
    loginUrl: "https://booking.enuguairlines.ng/vars/public/CustomerPanels/AgentLoginBS.aspx",
    requirementsUrl: "https://booking.enuguairlines.ng/VARS/Public/b/agentSearch.aspx",
  },
  XEJET: {
    logTag: "xejet-reschedule",
    label: "XeJet",
    loginUrl: "https://booking.xejet.com/VARS/public/CustomerPanels/AgentLoginBS.aspx",
    requirementsUrl: "https://booking.xejet.com/VARS/public/CustomerPanels/requirementsBS.aspx",
  },
  RANO: {
    logTag: "rano-reschedule",
    label: "Rano Air",
    loginUrl: "https://customer3.videcom.com/RanoAir/VARS/Public/CustomerPanels/AgentLoginBS.aspx",
    requirementsUrl: "https://customer3.videcom.com/RanoAir/VARS/Public/b/agentSearch.aspx",
  },
};

// "mail": the Change Flight page has no tick box for the flight — a no-show
// or a flown ticket, which can't be changed online. Staff email the airline.
export type RescheduleResult =
  | { status: "quote"; amount: number; screenshot: Buffer; flight: string }
  | { status: "done"; screenshot: Buffer; flight: string }
  // Nothing to pay and no Y from the control room yet: stopped before the password.
  | { status: "free"; oldFlight: string; newFlight: string }
  // No time given (or no flight at the time given) and several flights that day: the group picks one.
  | { status: "choose"; times: string[]; date: string; route: string }
  // Crane: no seat for everyone in the ticket's cabin on that flight. The group is told.
  | { status: "noseat"; cabin: "ECONOMY" | "BUSINESS"; flight: string; seats: number }
  | { status: "mail"; lastName: string | null; lastNames: string[]; flights: string[]; route: string | null; time: string | null };

interface TicketLeg {
  flight: string;
  route: string;
  departs: string;
  hasBox: boolean;
}

/** "Tue, 15 Dec 2026 19:30" → "19:30". */
export function departureTime(departs: string): string | null {
  const m = /\b(\d{1,2}):(\d{2})\b/.exec(departs);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/** Surnames on the booking page: "MR MUHAMMED ABDULWAHAB" → ABDULWAHAB. */
export function passengerSurnames(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/[\n\t]/)) {
    const m = /^\s*(?:MR|MRS|MS|MISS|MSTR|MASTER|DR|PROF)\.?\s+([A-Z][A-Z'\-]+(?:\s+[A-Z][A-Z'\-]+)+)\s*$/.exec(line);
    if (m) names.add(m[1].trim().split(/\s+/).pop()!);
  }
  return [...names];
}

/** "Total Payable: 984,000.00 NGN" → 984000; null when the page shows no total. */
export function readTotalPayable(text: string): number | null {
  const m = /total\s+payable\s*:?\s*(?:NGN\s*)?([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** The flight at the asked time: the exact time, else the same hour. */
export function pickDepartureTime(times: string[], wanted: string | null): string | null {
  if (times.length === 0) return null;
  // The only flight that day, unless a different time was asked for.
  if (times.length === 1 && (!wanted || times[0].slice(0, 2) === wanted.slice(0, 2))) return times[0];
  if (!wanted) throw new Error(`${times.length} flights that day (${times.join(", ")}). Add the time, e.g. "R 20 Dec 12:20".`);
  if (times.includes(wanted)) return wanted;
  const sameHour = times.filter((t) => t.slice(0, 2) === wanted.slice(0, 2));
  if (sameHour.length === 1) return sameHour[0];
  throw new Error(`No flight at ${wanted} that day (flights: ${times.join(", ")}).`);
}

export async function rescheduleVarsTicket(
  portal: VarsPortal,
  credentials: BookOnHoldCredentials,
  pnrRaw: string,
  request: RescheduleRequest,
  confirmFree = false
): Promise<RescheduleResult> {
  const { logTag } = portal;
  const pnr = pnrRaw.trim().toUpperCase();
  const id = changeId(portal.loginUrl, pnr, request);
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  let kept = false; // left open for the control room's Y
  try {
    const { context, page } = await establishSession(browser, portal.loginUrl, portal.requirementsUrl, credentials, logTag, true);
    await page.setViewportSize({ width: 1400, height: 950 });

    // --- Find the booking ---
    await openBooking(page, pnr, logTag);
    const surnames = passengerSurnames(await bodyText(page));

    // --- Change Flight: which flight ---
    await clickByText(page, /^\s*Change Flight\s*$/i, "the Change Flight link");
    await page.getByText(/select the flight you want to change|change booking/i).first().waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(800);
    const basket = await bodyText(page);
    const legs = await readTicketLegs(page);
    if (!legs.length) throw new Error(`${pnr}: no flights listed to change. Page: ${tidy(basket)}`);
    const describe = (l: TicketLeg) => [l.flight, l.route, l.departs].filter(Boolean).join(" ");
    // No tick boxes (or stars instead): a no-show or flown ticket — staff email the airline.
    // The route and time for the mail: the new ones asked for, else the ticket's own.
    const mail = (l: TicketLeg, flights: string[]): RescheduleResult => ({
      status: "mail",
      lastName: surnames[0] ?? null,
      lastNames: surnames,
      flights,
      route: request.origin && request.destination ? `${request.origin}-${request.destination}` : l.route.replace(/\s+/g, "") || null,
      time: request.time ?? departureTime(l.departs),
    });
    if (!legs.some((l) => l.hasBox)) {
      console.log(`[${logTag}] ${pnr}: no tick boxes on Change Flight — needs a mail`);
      let which = legs[0];
      try {
        which = legs[pickLegToChange(legs, request)];
      } catch {
        /* two flights and none named: the first one */
      }
      return mail(which, legs.map(describe));
    }
    const legIndex = pickLegToChange(legs, request);
    const leg = legs[legIndex];
    if (!leg.hasBox) {
      console.log(`[${logTag}] ${pnr}: no tick box for ${describe(leg)} — needs a mail`);
      return mail(leg, [describe(leg)]);
    }
    // "Same time": the ticket's own departure time. Otherwise the time is never guessed.
    if (!request.time && request.sameTime) request = { ...request, time: departureTime(leg.departs) };
    const newRoute = request.origin && request.destination ? `${request.origin}-${request.destination}` : leg.route.replace(/\s+/g, "");
    console.log(`[${logTag}] ${pnr}: changing ${leg.flight} ${leg.route} ${leg.departs} (${legs.length} flight(s) on the ticket)`);
    const cabin = ticketCabin(basket, legIndex);
    const seats = passengerSeats(basket);
    await page.evaluate((i) => {
      const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>("table tr")).filter((tr) =>
        Array.from(tr.querySelectorAll("td")).some((td) => /^[A-Z]{3}\s*-\s*[A-Z]{3}$/.test((td.textContent ?? "").trim()))
      );
      const box = rows[i]?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (box && !box.checked) box.click();
    }, legIndex);
    await clickByText(page, /^\s*Change\s*$/i, "the Change button");

    // --- New route and date ---
    await page.getByText(/^\s*Leaving\s*$/i).first().waitFor({ state: "visible", timeout: 20000 });
    if (request.origin && request.destination) {
      await setAirport(page, 0, request.origin, logTag);
      await page.waitForTimeout(1200); // the To list reloads after From changes
      await setAirport(page, 1, request.destination, logTag);
    }
    await setLeavingDate(page, request.date);
    console.log(`[${logTag}] ${pnr}: searching ${request.origin ?? "same"}-${request.destination ?? "route"} on ${request.date}`);
    await clickNext(page, "change-search", logTag);

    // --- The flight and fare ---
    const noFlight = page.getByText(/no flight available on selected date/i).first();
    const panels = page.locator(".tab-pane.active .flt-panel");
    await Promise.race([
      panels.first().waitFor({ state: "visible", timeout: 30000 }),
      noFlight.waitFor({ state: "visible", timeout: 30000 }),
    ]).catch(() => {});
    if (await noFlight.isVisible().catch(() => false)) throw new Error(`No flight on ${request.date} for that route.`);
    if (!(await panels.count())) throw new Error(`The flights for ${request.date} never showed. Page: ${tidy(await bodyText(page))}`);
    const times = await panels.evaluateAll((els) => els.map((el) => el.querySelector(".cal-Depart-time .time")?.textContent?.trim() ?? ""));
    const listed = times.filter(Boolean);
    let time: string | null;
    try {
      time = pickDepartureTime(listed, request.time);
    } catch {
      console.log(`[${logTag}] ${pnr}: ${request.time ? `no flight at ${request.time}` : "no time given"} — asking the group (flights: ${listed.join(", ")})`);
      return { status: "choose", times: listed, date: request.date, route: newRoute };
    }
    let fare;
    try {
      fare = await selectCheapestFare(page, 0, cabin, times.length > 1 ? (time ?? undefined) : undefined, logTag, seats);
    } catch (err) {
      if (err instanceof SeatsShortError) {
        throw new Error(err.count ? `Only ${err.count} seat(s) left on ${cabin.toLowerCase()} on that flight.` : `No ${cabin.toLowerCase()} seats left on that flight.`);
      }
      throw err;
    }
    const flightLine = `${request.date}${time ? ` ${time}` : ""} (${fare.band})`;
    console.log(`[${logTag}] ${pnr}: new flight ${flightLine}, fare ${fare.amount}`);
    await clickNext(page, "change-fare", logTag);

    // --- Payment ---
    await page.getByText(/total payable|^\s*password\s*$/i).first().waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(800);
    const total = readTotalPayable(await bodyText(page));
    console.log(`[${logTag}] ${pnr}: total payable ${total ?? "not shown"}`);
    if (total != null && total > 0) {
      const screenshot = await paymentPicture(page);
      return { status: "quote", amount: total, screenshot, flight: flightLine };
    }

    const newFlight = `${request.origin && request.destination ? `${request.origin} - ${request.destination}` : leg.route} ${flightLine}`;
    const press = { context, page, pnr, logTag, secret: credentials.password, flightLine };
    if (!confirmFree) {
      console.log(`[${logTag}] ${pnr}: nothing to pay — asking the control room before changing`);
      await holdChange<RescheduleResult>(
        id,
        loginKey(portal.loginUrl, credentials.username),
        async () => {
          const box = page.isClosed() ? 0 : await page.locator('#txtAgentPassword, input[type="password"]').filter({ visible: true }).count().catch(() => 0);
          if (!box || (readTotalPayable(await bodyText(page)) ?? 0) > 0) return { kind: "gone", why: "the payment page was no longer there", pressed: false };
          return confirmChange(press, true);
        },
        () => browser.close()
      );
      kept = true;
      return { status: "free", oldFlight: describe(leg), newFlight };
    }
    const done = await confirmChange(press, false);
    if (done.kind === "gone") throw new Error(`${pnr}: ${done.why}, so I stopped.`);
    return done.result;
  } finally {
    if (!kept) await browser.close().catch(() => {});
  }
}

/** The control room said Y to a free change whose page is still open: only the last step is left. Null when it isn't. */
export const finishVarsChange = (portal: VarsPortal, pnr: string, request: RescheduleRequest) =>
  finishHeldChange<RescheduleResult>(changeId(portal.loginUrl, pnr, request));

/** Nothing to pay and the control room said Y: confirm with the password. `waited`: the page stood open for the Y. */
export async function confirmChange(
  { context, page, pnr, logTag, secret, flightLine }: { context: BrowserContext; page: Page; pnr: string; logTag: string; secret: string; flightLine: string },
  waited: boolean
): Promise<Finish<RescheduleResult>> {
  const password = page.locator('#txtAgentPassword, input[type="password"]').filter({ visible: true }).first();
  if (!(await password.count())) throw new Error(`${pnr}: no amount and no password box on the payment page. Page: ${tidy(await bodyText(page))}`);
  await password.fill(secret);
  // Accept a "are you sure" box here rather than dismissing it.
  context.removeAllListeners("dialog");
  context.on("dialog", (d) => {
    console.log(`[${logTag}] dialog: "${d.message()}" — accepted`);
    d.accept().catch(() => {});
  });
  await clickNext(page, "change-confirm", logTag);
  // The portal's answer, not the payment page still showing while it works.
  await page
    .waitForFunction(() => /confirmation reference|manage my booking|invalid password|error|failed/i.test(document.body?.innerText ?? "") || !!document.querySelector("#txtSineCode"), undefined, { timeout: 30000, polling: 250 })
    .catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
  const after = await bodyText(page);
  // Signed out while it waited: the password is refused, so nothing was changed.
  if (waited && !/confirmation reference/i.test(after) && (/invalid password/i.test(after) || /AgentLogin/i.test(page.url()))) return { kind: "gone", why: "the portal had signed out", pressed: true };
  if (/invalid password|error|failed/i.test(after) && !/confirmation reference|manage my booking/i.test(after)) {
    throw new Error(`${pnr}: the change didn't go through: ${tidy(after)}`);
  }
  await page.getByText(/confirmation reference|manage my booking/i).first().waitFor({ state: "visible", timeout: 30000 });
  const screenshot = await bookingPicture(page, logTag);
  return { kind: "done", result: { status: "done", screenshot, flight: flightLine } };
}

export async function openBooking(page: Page, pnr: string, logTag: string): Promise<void> {
  const dashboard = portalPage(page.url(), "Dashboard.aspx");
  if (dashboard) await page.goto(withCarriedSessionId(dashboard, page.url()), { waitUntil: "domcontentloaded" }).catch(() => {});
  const toggle = page.locator("a.dropdown-toggle", { hasText: /find booking/i }).first();
  if (await toggle.count()) await toggle.click().catch(() => {});
  const item = page.locator(".dropdown-menu a", { hasText: /^\s*find booking\s*$/i }).first();
  await item.click({ timeout: 10000 }).catch(async () => {
    await item.evaluate((el) => (el as HTMLElement).click());
  });
  const box = page.locator(".modal", { hasText: /find pnr/i }).filter({ visible: true }).first();
  await box.waitFor({ state: "visible", timeout: 15000 });
  await box.locator('input[type="text"], input:not([type])').first().fill(pnr);
  await box.locator("button, a, input[type=button], input[type=submit]", { hasText: /^\s*search\s*$/i }).first().click();
  const found = page.getByText(/confirmation reference/i).first();
  const failed = page.locator(".toast-error, .toast-message, .alert-danger").filter({ visible: true }).first();
  await Promise.race([found.waitFor({ state: "visible", timeout: 30000 }), failed.waitFor({ state: "visible", timeout: 30000 })]).catch(() => {});
  if (!(await found.isVisible().catch(() => false))) {
    const why = (await failed.textContent().catch(() => null))?.trim();
    throw new Error(`Couldn't open booking ${pnr}${why ? `: ${why}` : ""}`);
  }
  console.log(`[${logTag}] ${pnr}: booking open`);
}

/** The agent-portal page next to the current one ("…/VARS/Public/b/Dashboard.aspx"). */
function portalPage(currentUrl: string, name: string): string | null {
  const m = /^(https?:\/\/[^?#]*\/VARS\/Public\/)/i.exec(currentUrl);
  return m ? `${m[1]}b/${name}` : null;
}

async function clickByText(page: Page, text: RegExp, what: string): Promise<void> {
  const el = page.locator("a, button, input[type=button], input[type=submit]", { hasText: text }).filter({ visible: true }).first();
  if (await el.count()) {
    await el.click({ timeout: 15000 });
  } else {
    const clicked = await page.evaluate((src) => {
      const re = new RegExp(src, "i");
      const match = Array.from(document.querySelectorAll<HTMLElement>("a, button, input[type=button], input[type=submit]")).find((e) =>
        re.test(e.textContent || (e as HTMLInputElement).value || "")
      );
      match?.click();
      return !!match;
    }, text.source);
    if (!clicked) throw new Error(`Couldn't find ${what}`);
  }
  await page.waitForLoadState("domcontentloaded").catch(() => {});
}

/**
 * The flights on the ticket under "Please select the flight you want to
 * change": every row with a route ("ABV - LOS"), and whether it has a usable
 * tick box (a no-show or flown flight shows none, or a star).
 */
async function readTicketLegs(page: Page): Promise<TicketLeg[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLTableRowElement>("table tr"))
      .map((tr) => {
        const cells = Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").replace(/\s+/g, " ").trim());
        const route = cells.find((c) => /^[A-Z]{3}\s*-\s*[A-Z]{3}$/.test(c)) ?? "";
        const flight = cells.find((c) => /^[A-Z0-9]{2}\d{2,4}$/.test(c)) ?? "";
        const departs = cells.find((c) => /\d{1,2}:\d{2}/.test(c)) ?? "";
        const box = tr.querySelector<HTMLInputElement>('input[type="checkbox"]');
        const hasBox = !!box && !box.disabled && box.offsetParent !== null;
        return { flight, route, departs, hasBox };
      })
      .filter((l) => l.route)
  );
}

/** The ticket's cabin, from the basket's "Fare Type" lines (ECONOMY SAVER → economy). */
export function ticketCabin(text: string, legIndex: number): CabinName {
  const types = Array.from(text.matchAll(/fare\s*type\s*:?\s*([A-Za-z][A-Za-z ]{2,30})/gi), (m) => m[1].trim());
  const type = types[legIndex] ?? types[0];
  return type ? fareCabin(type) : "ECONOMY";
}

/** Seats to find: adults and children on the booking (infants sit on a lap). */
export function passengerSeats(text: string): number {
  const adults = Number(/no\.?\s*of\s*adults\s*:?\s*(\d+)/i.exec(text)?.[1] ?? 1);
  const children = Number(/no\.?\s*of\s*child(?:ren)?\s*:?\s*(\d+)/i.exec(text)?.[1] ?? 0);
  return Math.max(1, adults + children);
}

async function setAirport(page: Page, which: 0 | 1, code: string, logTag: string): Promise<void> {
  const selects = page.locator("select").filter({ visible: true });
  const count = await selects.count();
  if (count < 2) throw new Error(`Couldn't find the From/To boxes (found ${count})`);
  const select = selects.nth(which);
  const value = await select.evaluate((el, codes) => {
    const opt = Array.from((el as HTMLSelectElement).options).find((o) => codes.some((c) => o.value.toUpperCase() === c || o.text.toUpperCase().includes(`(${c})`)));
    return opt ? opt.value : null;
  }, airlineCodes(code));
  if (!value) throw new Error(`${code} isn't in the ${which === 0 ? "From" : "To"} list`);
  await select.selectOption(value);
  console.log(`[${logTag}] ${which === 0 ? "from" : "to"} ${code}`);
}

async function setLeavingDate(page: Page, isoDate: string): Promise<void> {
  const { y, m, d } = dateParts(isoDate);
  const done = await page.evaluate(
    ({ y, m, d }) => {
      const w = window as unknown as { $?: (el: Element) => { datepicker: (op: string, v?: Date) => unknown } };
      const inputs = Array.from(document.querySelectorAll<HTMLInputElement>("input.hasDatepicker, input[id*='date' i], input[name*='date' i]")).filter(
        (el) => el.offsetParent !== null
      );
      const input = inputs[inputs.length - 1];
      if (!input) return false;
      if (w.$) {
        try {
          w.$(input).datepicker("setDate", new Date(y, m, d));
          return true;
        } catch {
          /* not a jQuery datepicker */
        }
      }
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      input.value = `${String(d).padStart(2, "0")}-${months[m]}-${y}`;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    { y, m, d }
  );
  if (!done) throw new Error("Couldn't find the Leaving date box");
}

/**
 * The "Payment" box (Total Payable, the invoice) and the "Password" box under
 * it, as in the TDIS staff screenshot; the whole page if they can't be found.
 */
async function paymentPicture(page: Page): Promise<Buffer> {
  const box = await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll<HTMLElement>(".panel, .card")).filter((el) => el.offsetParent !== null);
    const heading = (el: HTMLElement) => (el.querySelector(".panel-heading, .card-header")?.textContent ?? "").trim();
    const payment = panels.find((el) => /^payment$/i.test(heading(el)) || /total payable/i.test(el.innerText.slice(0, 200)));
    if (!payment) return null;
    const password = panels.find((el) => /^password$/i.test(heading(el)));
    const rects = [payment, password].filter(Boolean).map((el) => el!.getBoundingClientRect());
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    return { x: Math.max(0, left - 8), y: Math.max(0, top + window.scrollY - 8), width: right - left + 16, height: bottom - top + 16 };
  });
  if (!box || box.width < 100 || box.height < 60) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: box });
}

/**
 * The changed booking as staff send it (TDIS, 2026-12-23): from the airline's
 * logo down to the last passenger, with the reference, the flight and every
 * name, and no payment part. On a wide window the portal puts "Payment
 * Summary" beside the flight, and cutting above it left only a strip
 * (AGZW9B), so the window is narrowed until it goes under, the payment box is
 * hidden wherever it is, and the cut is made under the last passenger.
 */
export async function bookingPicture(page: Page, logTag: string): Promise<Buffer> {
  await page.setViewportSize({ width: 980, height: 950 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  // The flight and passenger rows load after the page itself.
  const shown = await page
    .waitForFunction(
      () => {
        const text = document.body?.innerText ?? "";
        return /\b(?:depart|arrive)\b/i.test(text) && /\b\d{1,2}:\d{2}\b/.test(text) && /\b(?:no ticket|(?:not )?checked in|ticketed)\b/i.test(text);
      },
      null,
      { timeout: 20000 }
    )
    .then(() => true)
    .catch(() => false);
  if (!shown) console.warn(`[${logTag}] the flight or passengers didn't show on the booking page before the picture`);
  await page.waitForTimeout(800);
  const box = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((el) => el.offsetParent !== null);
    const own = (el: HTMLElement) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").trim();
    const start = all.find((el) => /^manage my booking$/i.test(own(el)));
    // Each passenger's row ends in "No Ticket" / "Not Checked IN" / "Ticketed".
    const rows: HTMLElement[] = [];
    let last = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!/^(no ticket|not checked in|checked in|ticketed)$/i.test((n.textContent ?? "").trim())) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const rect = range.getBoundingClientRect();
      if (!rect.height || !n.parentElement) continue;
      rows.push(n.parentElement);
      last = Math.max(last, rect.bottom + window.scrollY);
    }
    // The whole payment part: as far up as holds neither the booking's heading nor a passenger.
    const pay = all.find((el) => /^payment summary$/i.test(own(el)));
    let payTop: number | null = null;
    if (pay) {
      let part: HTMLElement = pay;
      while (part.parentElement && part.parentElement !== document.body) {
        const up: HTMLElement = part.parentElement;
        if ((start && up.contains(start)) || rows.some((r) => up.contains(r)) || /\b(?:depart|arrive)\b/i.test(up.innerText)) break;
        part = up;
      }
      payTop = part.getBoundingClientRect().top + window.scrollY;
      part.style.visibility = "hidden";
      for (const el of Array.from(part.querySelectorAll<HTMLElement>("*"))) el.style.visibility = "hidden";
    }
    const under = last > 0 && payTop != null && payTop > last ? payTop : Infinity;
    const end = document.documentElement.scrollHeight;
    // No passenger row known: the whole page, its payment parts hidden (below).
    const bottom = last > 0 ? Math.min(last + 26, under, end) : end;
    return { bottom, width: document.documentElement.clientWidth, rows: rows.length, start: !!start, pay: payTop == null ? "none" : payTop > last ? "under" : "beside" };
  });
  console.log(`[${logTag}] booking picture: ${box.rows} passenger row(s), payment ${box.pay}, heading ${box.start}, cut at ${Math.round(box.bottom)}`);
  if (!box.rows) {
    await hideMoney(page);
    return page.screenshot({ fullPage: true });
  }
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: box.width, height: Math.round(box.bottom) } });
}

/** Hides the payment parts of the result page before the picture. */
async function hideMoney(page: Page): Promise<void> {
  await page.evaluate(() => {
    const money = /total payable|amount outstanding|payment|pay now|invoice|flights total|fare\s*:|NGN/i;
    for (const box of Array.from(document.querySelectorAll<HTMLElement>(".panel, .card, .well, .alert"))) {
      const heading = box.querySelector(".panel-heading, .card-header, h1, h2, h3, h4")?.textContent ?? "";
      if (/payment|summary|outstanding|pay/i.test(heading) || /total payable|amount outstanding|pay now/i.test(box.innerText.slice(0, 300))) {
        box.style.display = "none";
      }
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("td, span, div, p, li"))) {
      if (el.children.length === 0 && money.test(el.textContent ?? "") && /\d/.test(el.textContent ?? "")) el.style.visibility = "hidden";
    }
  });
}

async function bodyText(page: Page): Promise<string> {
  return page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
}

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}
