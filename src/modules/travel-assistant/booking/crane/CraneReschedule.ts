import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { pickLegToChange, type RescheduleRequest } from "../../../booking-desk/rescheduleRequest";
import { airlineCodes, sameAirport } from "../../core/airportCodes";
import { parseFlightQuery } from "../../parser/parseFlightQuery";
import { botSessionFor, settled } from "../airpeace/AirPeaceBookOnHold";
import { readAvailability } from "../airpeace/AirPeaceSearch";
import { requireSignedIn, readPortalPage, StaffSignInNeeded, waitForSearchForm } from "../airpeace/savedSession";
import type { RescheduleResult } from "../vars-platform/VarsReschedule";
import { whileBusy } from "../airpeace/busyLogins";
import { changeId, finishHeldChange, holdChange, loginKey, releaseLogin, type Finish } from "../heldChange";
import { CRANE_PORTALS, craneBrowserChannel, portalUrl, type CraneAirline } from "./cranePortals";
import { isAbroad } from "../../core/nigerianAirports";
import { businessLetters, isBusinessRow, parseClassRow, type ClassRow } from "./craneFares";
import { craneSignIn, type CraneLogin } from "./craneSignIn";

// Rescheduling a ticket on the Crane agent portals (Air Peace, Aero, Ibom,
// Arik), from TDIS staff screen recordings of Air Peace (2026-12-22):
//   the PNR in the "PNR or Ticket Number" box, Search -> the booking
//   tick the flight under Flight Details, "Change Flight"
//   Change Flight: From / To, One way, Departure Date, Search
//   the flights that day: the flight, its class row, the price, CONTINUE
//   TicketPreview: the Exchanged / New table and its TOTAL, "I accepted",
//     "Approve changes and retrieve PNR" / "Buy and Complete Reissue"
// The class (TDIS, 2026-12-22 and 2026-12-23): the ticket's own fare when it has
// seats, else the next cheapest class above it in the same cabin; never a lower
// one (that downgrades the ticket), never business for economy or the reverse.
// No seat left in the ticket's cabin: the group is told so.
// With an amount to pay the bot stops at that table: the picture goes to the
// group for advice with the amount. With nothing to pay it stops too and the
// control room is asked Y/N, with the page kept open (heldChange.ts). Only after
// a Y is it finished there, or the whole thing run again with confirmFree: ticking "I accepted" and pressing "Buy and Complete Reissue"
// (TDIS video 3), and only when the TOTAL still reads 0.00.
//
// Arik (TDIS recording, 2026-12-23) goes the same way; its last page says "read
// and accept" and "Buy and Reissue" instead.
//
// Not run against the live portal yet: the steps and words come from the
// recordings; elements are found by their visible text.

export interface CraneTicketLeg {
  flight: string; // "P47130"
  route: string; // "LOS-ABV"
  cls: string; // "N"
  date: string; // "22/12/2026"
  time: string; // "16:30"
  hasBox: boolean;
}

const log = (airline: CraneAirline) => `${CRANE_PORTALS[airline].configModule}-reschedule`;

/** A city on the booking page ("Lagos", "Port Harcourt") as its code. */
function cityCode(city: string): string | null {
  const t = city.trim();
  if (/^[A-Z]{3}$/.test(t)) return t;
  const q = parseFlightQuery(`${t} to ${t === "Lagos" ? "Abuja" : "Lagos"} tomorrow`);
  return q.origin ?? null;
}

/**
 * The Flight Details rows: "P47130 | Lagos | Abuja | N | 22/12/2026 | Tue |
 * 16:30 | 17:50 | 0 | E190-100 | HK | | 11A | A | RZ", each with its tick box.
 */
export function readTicketLegs(rows: { cells: string[]; hasBox: boolean }[]): CraneTicketLeg[] {
  const legs: CraneTicketLeg[] = [];
  for (const { cells, hasBox } of rows) {
    const at = cells.findIndex((c) => /^[A-Z0-9]{2}\d{2,5}$/.test(c));
    if (at < 0) continue;
    const date = cells.find((c) => /^\d{2}\/\d{2}\/\d{4}$/.test(c));
    const time = cells.find((c) => /^\d{1,2}:\d{2}$/.test(c));
    const cls = cells.slice(at + 3).find((c) => /^[A-Z]$/.test(c));
    if (!date || !time || !cls) continue;
    const from = cityCode(cells[at + 1] ?? "");
    const to = cityCode(cells[at + 2] ?? "");
    legs.push({ flight: cells[at]!, route: from && to ? `${from}-${to}` : `${cells[at + 1]}-${cells[at + 2]}`, cls, date, time: time.padStart(5, "0"), hasBox });
  }
  return legs;
}

/**
 * The ticket's fare code, from the top of the Change Flight page:
 * "23-DEC-26 W3-725-Y ABV-LOS 12:05-13:20 HK YOWDMPK". Null when not shown.
 */
export function readTicketBasis(text: string, leg: Pick<CraneTicketLeg, "flight" | "cls" | "date">): string | null {
  const lines = text.matchAll(/\b(\d{2})-[A-Z]{3}-\d{2}\s+([A-Z0-9]{2})-?(\d{2,5})-([A-Z])\s+[A-Z]{3}-[A-Z]{3}\s+[\d:]+\s*-\s*[\d:]+\S*\s+[A-Z]{2}\s+([A-Z0-9]{3,})/g);
  const hit = Array.from(lines).find((m) => `${m[2]}${m[3]}` === leg.flight && m[4] === leg.cls && m[1] === leg.date.slice(0, 2));
  return hit?.[5] ?? null;
}

export type FareChoice =
  | { kind: "ok"; row: ClassRow }
  | { kind: "none"; cabin: "ECONOMY" | "BUSINESS" } // nothing open for everyone in the ticket's cabin
  | { kind: "lower"; cabin: "ECONOMY" | "BUSINESS"; row: ClassRow }; // only cheaper classes than the ticket's are open

/**
 * The fare for the new flight, always in the ticket's own cabin (TDIS,
 * 2026-12-22 and 2026-12-23): the ticket's own fare code (Arik lists class Y six
 * times), else its class, else the next cheapest open class above it. A lower
 * class is never taken by itself: that would downgrade the ticket.
 */
export function rescheduleFare(rows: ClassRow[], ticket: { cls: string; basis?: string | null }, seats: number, airline: CraneAirline, abroad = false): FareChoice {
  const own = rows.find((r) => !!ticket.basis && r.basis === ticket.basis && r.cls === ticket.cls) ?? null;
  const sameClass = rows.filter((r) => r.cls === ticket.cls).sort((a, b) => a.price - b.price);
  const known = own ?? sameClass[0] ?? null;
  const business = known ? isBusinessRow(known, airline, abroad) : businessLetters(airline).has(ticket.cls);
  const cabin = business ? "BUSINESS" : "ECONOMY";
  if (own && own.seats >= seats) return { kind: "ok", row: own };
  const open = rows.filter((r) => r.seats >= seats && isBusinessRow(r, airline, abroad) === business).sort((a, b) => a.price - b.price);
  if (!open.length) return { kind: "none", cabin };
  // The class isn't listed on that flight: the cabin's cheapest.
  if (!known) return { kind: "ok", row: open[0]! };
  const same = own ? undefined : open.find((r) => r.cls === ticket.cls);
  const next = same ?? open.find((r) => r.price > known.price);
  return next ? { kind: "ok", row: next } : { kind: "lower", cabin, row: open[open.length - 1]! };
}

/**
 * The flight(s) at the asked time: the exact time, else the only time in that
 * hour ("12pm" is the 12:05). Two flights can leave at the same minute (Arik
 * W3-734 and W3-736, 18:05), so all of them come back. Empty: ask the group.
 */
export function flightsAtTime<T extends { departs: string }>(flights: T[], time: string | null): T[] {
  const at = (f: T) => f.departs.slice(11, 16);
  const times = Array.from(new Set(flights.map(at)));
  if (!time) return times.length === 1 ? flights : [];
  if (times.includes(time)) return flights.filter((f) => at(f) === time);
  const sameHour = times.filter((t) => t.slice(0, 2) === time.slice(0, 2));
  return sameHour.length === 1 ? flights.filter((f) => at(f) === sameHour[0]) : [];
}

/** "Payment Method - Total Amount : 15000.0 NGN" -> 15000; null when not shown. */
export function readPaymentAmount(text: string): number | null {
  const m = /Payment Method\s*-\s*Total Amount\s*:\s*([\d,]+(?:\.\d+)?)/i.exec(text);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

/**
 * The TOTAL of the Exchanged / New table(s), one per passenger: "TOTAL … NGN
 * 1,500.00" (the currency first). Not the fare box's "TOTAL 252,100.00 NGN".
 * Null when none is shown.
 */
export function readExchangeTotal(text: string): number | null {
  const totals = Array.from(text.matchAll(/^\s*TOTAL\b[^\n]*?NGN\s*(-?[\d,]+\.\d{2})\s*$/gm), (m) => Number(m[1]!.replace(/,/g, "")));
  if (!totals.length) return null;
  return totals.reduce((a, b) => a + b, 0);
}

/** Adults and children on the booking ("1Adult", "2 Adult 1 Child"); infants sit on a lap. */
export function bookingSeats(text: string): number {
  const adults = Number(/(\d+)\s*Adult/i.exec(text)?.[1] ?? 1);
  const children = Number(/(\d+)\s*Child/i.exec(text)?.[1] ?? 0);
  return Math.max(1, adults + children);
}

/** The last button: "Buy and Complete Reissue" (Air Peace), "Buy and Reissue" (Arik). */
const REISSUE = /Buy and (?:Complete )?Reissue/i;

const isoToDmy = (iso: string) => iso.split("-").reverse().join("/");

export async function rescheduleCraneTicket(
  airline: CraneAirline,
  credentials: CraneLogin,
  pnrRaw: string,
  request: RescheduleRequest,
  confirmFree = false,
  // The last button was pressed on a page that had signed out: stop if the ticket already shows the new flight.
  mayBeDone = false
): Promise<RescheduleResult> {
  const NAME = CRANE_PORTALS[airline].name;
  const LOG = log(airline);
  const pnr = pnrRaw.trim().toUpperCase();
  const id = changeId(airline, pnr, request);
  const login = loginKey(airline, credentials.username);
  await releaseLogin(login);
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  let kept = false; // left open for the control room's Y
  let confirmed = confirmFree;
  try {
    let page = (await recentSession(browser, airline, login)) ?? (await botSessionFor(browser, airline, credentials.username));
    if (!page) {
      const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      page = await craneSignIn(context, airline, credentials).catch((err) => {
        throw err instanceof StaffSignInNeeded ? new Error(err.message) : err;
      });
    }
    const said: string[] = [];
    page.on("dialog", (d) => {
      said.push(d.message());
      // "Are you sure?" on the reissue, once the control room said Y; anything else is closed.
      // "Are you sure You want to change selected flight ?": only opens the Change Flight search (nothing is changed yet).
      if (/want to change selected flight/i.test(d.message())) d.accept().catch(() => {});
      else if (confirmed && /sure|confirm|continue|proceed/i.test(d.message())) d.accept().catch(() => {});
      else d.dismiss().catch(() => {});
    });

    // --- The booking ---
    await openPnr(page, pnr, NAME, LOG);
    recent.set(login, { state: await page.context().storageState(), at: Date.now() });
    const bookingText = await page.locator("body").innerText();
    if (/Status\s*:?\s*Option PNR/i.test(bookingText)) throw new Error(`${pnr} is on hold, not ticketed: nothing to reschedule.`);
    const rawRows = await flightRows(page);
    const legs = readTicketLegs(rawRows);
    if (!legs.length) throw new Error(`${pnr}: no flights listed on the booking.`);
    const describe = (l: CraneTicketLeg) => `${l.flight} ${l.route} ${l.date} ${l.time} (${l.cls})`;
    const legIndex = pickLegToChange(legs, request);
    const leg = legs[legIndex]!;
    if (!leg.hasBox) {
      return { status: "mail", lastName: null, lastNames: [], flights: [describe(leg)], route: request.origin && request.destination ? `${request.origin}-${request.destination}` : leg.route, time: request.time ?? leg.time };
    }
    if (!request.time && request.sameTime) request = { ...request, time: leg.time };
    const [oldFrom, oldTo] = leg.route.split("-");
    const from = request.origin ?? oldFrom!;
    const to = request.destination ?? oldTo!;
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) throw new Error(`${pnr}: couldn't read the route of ${describe(leg)}. Add it, e.g. "R ABV-LOS 25 Dec".`);
    if (mayBeDone && legs.some((l) => sameAirport(from, l.route.slice(0, 3)) && sameAirport(to, l.route.slice(4)) && l.date === isoToDmy(request.date) && (!request.time || l.time === request.time))) {
      throw new Error(`${pnr} already shows ${from}-${to} on ${request.date}: the change looks done. Please check it on ${NAME}.`);
    }
    const seats = bookingSeats(bookingText);
    console.log(`[${LOG}] ${pnr}: changing ${describe(leg)} to ${from}-${to} ${request.date} ${request.time ?? ""} (${seats} seat(s))`);

    // --- Change Flight ---
    // One flight: not ticked, as staff do it (ticking it made Air Peace reload the booking, 2026-12-22).
    if (legs.length > 1) await tickFlight(page, legIndex);
    // "Reason :" under Flight Options (#cancelReason): always "voluntary" (TDIS, 2026-12-22).
    const reason = page.locator("#cancelReason");
    if (await reason.count()) await reason.fill("voluntary").catch(() => {});
    await clickText(page, /^\s*Change Flight\s*$/i, `${NAME}'s Change Flight button`);
    const opened = await page.waitForURL(/SegChangeSearch/i, { timeout: 30_000 }).then(() => true, () => false);
    if (!opened) throw new Error(`${NAME} didn't open Change Flight for ${pnr}${said.length ? `: ${said.join(" ")}` : "."}`);
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    const basis = readTicketBasis(await page.locator("body").innerText(), leg);
    console.log(`[${LOG}] ${pnr}: ticket fare ${basis ?? "not shown"}`);
    await fillChangeSearch(page, from, to, request.date, NAME, [oldFrom!, oldTo!]);
    await Promise.all([page.waitForURL(/Availability/i, { timeout: 45_000 }).catch(() => {}), clickText(page, /^\s*Search\s*$/i, "the Search button", true)]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    requireSignedIn(await readPortalPage(page), NAME);
    await settled(page, 20_000);

    // --- The flight and its class ---
    const flights = await readAvailability(page, { from, to, dateISO: request.date });
    if (!flights.length) throw new Error(`No ${NAME} ${from}-${to} flight on ${request.date}.`);
    const candidates = flightsAtTime(flights, request.time);
    if (!candidates.length) {
      const times = Array.from(new Set(flights.map((f) => f.departs.slice(11, 16))));
      console.log(`[${LOG}] ${pnr}: ${request.time ? `no flight at ${request.time}` : "no time given"} — asking the group (${times.join(", ")})`);
      return { status: "choose", times, date: request.date, route: `${from}-${to}` };
    }
    // Usually one flight; two at the same minute are both looked at before saying there's no seat.
    let flight = candidates[0]!;
    let choice: FareChoice | null = null;
    let rowIndex = -1;
    for (const f of candidates) {
      const listed = page.locator(".flight").filter({ hasText: `${f.flightNo} |` }).first();
      await listed.locator("[id^=flightDetail_][id$=_collapsed]").first().click().catch(() => {});
      const lines = listed.locator(".flight-detail-row");
      await lines.first().waitFor({ state: "attached", timeout: 20_000 });
      const read = (await lines.allTextContents()).map(parseClassRow);
      const rows = read.filter((r): r is ClassRow => r != null);
      console.log(`[${LOG}] ${f.flightNo}: ${rows.map((r) => `${r.cls}${r.seats}=${r.price}`).join(" ")} (ticket ${leg.cls} ${basis ?? ""})`);
      // Nothing readable isn't "no seat": the group must not be told that.
      if (!rows.length) throw new Error(`Couldn't read the classes of ${f.flightNo} on ${NAME}, so I stopped.`);
      const c = rescheduleFare(rows, { cls: leg.cls, basis }, seats, airline, isAbroad(from, to));
      if (!choice || c.kind === "ok" || (choice.kind === "none" && c.kind === "lower")) {
        choice = c;
        flight = f;
        rowIndex = c.kind === "ok" ? read.indexOf(c.row) : -1;
      }
      if (c.kind === "ok") break;
    }
    const newRoute = `${from} - ${to} ${request.date} ${flight.departs.slice(11, 16)}`;
    if (!choice || choice.kind === "none") {
      console.log(`[${LOG}] ${pnr}: no ${choice?.cabin ?? ""} seat on ${flight.flightNo}`);
      return { status: "noseat", cabin: choice?.cabin ?? "ECONOMY", flight: newRoute, seats };
    }
    if (choice.kind === "lower") {
      throw new Error(`Class ${leg.cls} and the ${choice.cabin.toLowerCase()} classes above it are full on ${flight.flightNo} ${flight.departs.slice(11, 16)}. Only cheaper ones are open (up to ${choice.row.cls}, ${choice.row.priceText}), which would downgrade the ticket, so I stopped.`);
    }
    const chosen = choice.row;
    const block = page.locator(".flight").filter({ hasText: `${flight.flightNo} |` }).first();
    const row = block.locator(".flight-detail-row").nth(rowIndex);
    // The visible price opens the row; its fare button may already be there, hidden.
    await row.locator("text=/NGN/").filter({ visible: true }).last().click({ timeout: 15_000 });
    const inRow = row.locator(`input[type=submit][value='${chosen.priceText}']`);
    const pick = (await inRow.count()) ? inRow.first() : block.locator(`input[type=submit][value='${chosen.priceText}']`).first();
    await pick.waitFor({ state: "visible", timeout: 15_000 });
    await pick.click();
    await page.waitForTimeout(1_500);
    const flightLine = `${request.date} ${flight.departs.slice(11, 16)} (class ${chosen.cls}${chosen.cls !== leg.cls ? `, was ${leg.cls}` : ""})`;
    console.log(`[${LOG}] ${pnr}: new flight ${flight.flightNo} ${flightLine}`);

    // CONTINUE: the change's price page. Nothing is changed yet there.
    await page.locator("#btnContinue").waitFor({ state: "visible", timeout: 15_000 });
    await Promise.all([page.waitForURL(/TicketPreview|RezvPaxEntry/, { timeout: 45_000 }).catch(() => {}), page.locator("#btnContinue").click({ noWaitAfter: true })]);
    if (/RezvPaxEntry/.test(page.url())) throw new Error(`${NAME} asked for the passengers again instead of the change's price, so I stopped.`);
    await page.getByText(/Exchanged/i).first().waitFor({ state: "visible", timeout: 30_000 });
    await settled(page);
    const priceText = await page.locator("body").innerText();
    const table = readExchangeTotal(priceText);
    // The page's own "Total Amount" to pay wins when the table says nothing is due.
    const total = table === 0 ? readPaymentAmount(priceText) ?? 0 : table;
    console.log(`[${LOG}] ${pnr}: change total ${total ?? "not shown"}`);
    if (total == null) throw new Error(`${pnr}: couldn't read the change's TOTAL, so I stopped. ${said.join(" ")}`.trim());
    if (total < 0) throw new Error(`${pnr}: the change shows a refund (${total.toLocaleString("en-US")} NGN), so I stopped. Please check it.`);
    if (total > 0) return { status: "quote", amount: total, screenshot: await changePicture(page), flight: flightLine };

    const newFlight = `${from} - ${to} ${flightLine}`;
    const press = { page, pnr, LOG, NAME, said, flightNo: flight.flightNo, flightLine };
    if (!confirmFree) {
      console.log(`[${LOG}] ${pnr}: nothing to pay — asking the control room before reissuing`);
      let closed = () => {};
      const open = new Promise<void>((r) => (closed = r));
      await holdChange<RescheduleResult>(
        id,
        login,
        async () => {
          if (page.isClosed()) return { kind: "gone", why: "the page had closed", pressed: false };
          const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
          if (readExchangeTotal(text) !== 0 || (readPaymentAmount(text) ?? 0) !== 0) return { kind: "gone", why: "the page no longer showed 0.00", pressed: false };
          confirmed = true;
          return reissue(press, true);
        },
        async () => {
          closed();
          await browser.close().catch(() => {});
        }
      );
      kept = true;
      void whileBusy(airline, credentials.username, () => open); // the balance read takes another login meanwhile
      return { status: "free", oldFlight: describe(leg), newFlight };
    }
    const done = await reissue(press, false);
    if (done.kind === "gone") throw new Error(`${pnr}: ${done.why}, so I stopped.`);
    return done.result;
  } finally {
    if (!kept) await browser.close().catch(() => {});
  }
}

/** The control room said Y to a free change whose page is still open: only the last step is left. Null when it isn't. */
export const finishCraneChange = (airline: CraneAirline, pnr: string, request: RescheduleRequest) =>
  finishHeldChange<RescheduleResult>(changeId(airline, pnr, request));

/** Nothing to pay and the control room said Y: tick the terms and reissue. `waited`: the page stood open for the Y. */
async function reissue(
  { page, pnr, LOG, NAME, said, flightNo, flightLine }: { page: Page; pnr: string; LOG: string; NAME: string; said: string[]; flightNo: string; flightLine: string },
  waited: boolean
): Promise<Finish<RescheduleResult>> {
  if (!(await acceptTerms(page))) {
    console.log(`[${LOG}] ${pnr}: accept box not ticked. ${await describeTerms(page).catch(() => "unreadable")}`);
    throw new Error(`${pnr}: couldn't tick "I accepted" / "read and accept" on the change page, so I stopped. Nothing was changed.`);
  }
  await settled(page); // the page can answer the tick
  // The portal's own buttons can be <div onclick>, and a hidden copy can come first.
  const buttons = page
    .locator("a, button, input[type=submit], input[type=button], div[onclick]", { hasText: REISSUE })
    .or(page.locator("input[value*='Complete Reissue' i], input[value*='Buy and Reissue' i]"));
  const seen = buttons.filter({ visible: true });
  const button = (await seen.count()) ? seen.last() : buttons.first();
  if (!(await button.count())) throw new Error(`${pnr}: no "Buy and Reissue" button, so I stopped.`);
  const lastLook = await page.locator("body").innerText();
  if (readExchangeTotal(lastLook) !== 0 || (readPaymentAmount(lastLook) ?? 0) !== 0) throw new Error(`${pnr}: the change no longer shows 0.00, so I stopped.`);
  const before = Date.now();
  await button.click();
  // The portal's answer, not the change page still showing while it works.
  await page
    .waitForFunction((src) => !!document.body && !new RegExp(src, "i").test(document.body.innerText + Array.from(document.querySelectorAll<HTMLInputElement>("input[type=submit], input[type=button]"), (b) => b.value).join(" ")), REISSUE.source, { timeout: 45_000, polling: 250 })
    .catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => {});
  await settled(page);
  if (waited && (await readPortalPage(page)) !== "signed-in") return { kind: "gone", why: "the portal had signed out", pressed: true };
  const after = await page.locator("body").innerText();
  if (REISSUE.test(after) && /Exchanged/i.test(after)) {
    throw new Error(`${pnr}: ${NAME} didn't complete the reissue. ${said.join(" ")}`.trim());
  }
  console.log(`[${LOG}] ${pnr}: reissued on ${flightNo} ${flightLine} (${Date.now() - before} ms after the button)`);
  return { kind: "done", result: { status: "done", screenshot: await reissuedPicture(page), flight: flightLine } };
}

// The sign-in of a login's last reschedule, kept in memory a few minutes: the
// group's pick of a time, or a Y after the page was let go, needn't sign in again.
const RECENT_MS = 10 * 60_000;
const recent = new Map<string, { state: Awaited<ReturnType<BrowserContext["storageState"]>>; at: number }>();

async function recentSession(browser: Browser, airline: CraneAirline, login: string): Promise<Page | null> {
  const last = recent.get(login);
  recent.delete(login);
  if (!last || Date.now() - last.at > RECENT_MS) return null;
  const context = await browser.newContext({ storageState: last.state, viewport: { width: 1400, height: 1000 } });
  try {
    const page = await context.newPage();
    await page.goto(portalUrl(airline, "JSF/RezvEntry.xhtml"), { waitUntil: "domcontentloaded", timeout: 15_000 });
    await waitForSearchForm(page, 8_000);
    if ((await readPortalPage(page)) === "signed-in" && (await page.locator("input[placeholder*='PNR' i]").count())) {
      console.log(`[${log(airline)}] still signed in from the last reschedule`);
      return page;
    }
  } catch {
    /* signed out or slow: a normal sign-in */
  }
  await context.close().catch(() => {});
  return null;
}

export async function openPnr(page: Page, pnr: string, NAME: string, LOG: string): Promise<void> {
  const box = page.locator("input[placeholder*='PNR' i]").filter({ visible: true }).first();
  await box.waitFor({ state: "visible", timeout: 20_000 });
  await box.fill(pnr);
  await Promise.all([page.waitForURL(/RezvEdit/i, { timeout: 30_000 }).catch(() => {}), box.press("Enter")]);
  if (!/RezvEdit/i.test(page.url())) {
    const search = page.locator("button, a, input[type=submit]", { hasText: /^\s*Search\s*$/i }).filter({ visible: true }).first();
    await Promise.all([page.waitForURL(/RezvEdit/i, { timeout: 30_000 }).catch(() => {}), search.click().catch(() => {})]);
  }
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  if (!(await page.getByText(new RegExp(`PNR\\s*:\\s*${pnr}`, "i")).first().isVisible().catch(() => false))) {
    const said = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(`Couldn't open booking ${pnr} on ${NAME}: ${said}`);
  }
  console.log(`[${LOG}] ${pnr}: booking open`);
}

/**
 * Ticks the change page's "I accepted" / "read and accept" box; true once it is
 * ticked. The portal draws some boxes itself and hides the real one, and the
 * words can sit apart from it (Air Peace, 1M340A, 2026-12-23), so the box is
 * the one nearest the words, pressed on what a person sees first.
 */
export async function acceptTerms(page: Page): Promise<boolean> {
  let found = false;
  for (let i = 0; !found && i < 10; i++) {
    if (i) await page.waitForTimeout(1_000);
    found = await page.evaluate(() => {
      const words = /\bI\s+(?:have\s+)?(?:read\s+and\s+)?accept|read\s+and\s+accept/i;
      const holders = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter(
        (e) => !/^(SCRIPT|STYLE)$/.test(e.tagName) && words.test(e.textContent ?? "") && !Array.from(e.children).some((k) => words.test(k.textContent ?? ""))
      );
      for (const holder of holders) {
        const label = holder.closest("label");
        const named = label?.htmlFor ? document.getElementById(label.htmlFor) : null;
        let box = named instanceof HTMLInputElement && named.type === "checkbox" ? named : null;
        // Up from the words to the first part that holds a tick box; the closest one to the words.
        for (let up: HTMLElement | null = holder, n = 0; !box && up && up !== document.body && n < 6; up = up.parentElement, n++) {
          const at = holder.getBoundingClientRect();
          const near = Array.from(up.querySelectorAll<HTMLInputElement>("input[type=checkbox]"))
            .filter((b) => !b.disabled)
            .map((b) => {
              // A hidden box has no place of its own: the part drawn around it does.
              let shown: HTMLElement = b;
              while (shown.parentElement && shown !== up && shown.getBoundingClientRect().width === 0) shown = shown.parentElement;
              const r = shown.getBoundingClientRect();
              return { b, far: Math.abs(r.top + r.height / 2 - (at.top + at.height / 2)) * 3 + Math.abs(r.left - at.left) };
            })
            .sort((x, y) => x.far - y.far);
          box = near[0]?.b ?? null;
        }
        if (!box) continue;
        box.setAttribute("data-tdis-accept", "1");
        const drawn = box.closest(".ui-chkbox")?.querySelector(".ui-chkbox-box") ?? box.parentElement?.querySelector(".iCheck-helper") ?? null;
        drawn?.setAttribute("data-tdis-drawn", "1");
        const text = (box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : null) ?? box.closest("label");
        text?.setAttribute("data-tdis-label", "1");
        return true;
      }
      return false;
    });
  }
  if (!found) return false;

  const ticked = () => page.evaluate(() => !!document.querySelector<HTMLInputElement>("[data-tdis-accept]")?.checked);
  const quick = { timeout: 3_000 };
  const presses = [
    () => page.locator("[data-tdis-drawn]").first().click(quick),
    () => page.locator("[data-tdis-accept]").first().click(quick),
    // At its left edge: the words can hold a link to the terms.
    () => page.locator("[data-tdis-label]").first().click({ ...quick, position: { x: 3, y: 5 } }),
    () => page.evaluate(() => document.querySelector<HTMLInputElement>("[data-tdis-accept]")?.click()),
  ];
  const there = ["[data-tdis-drawn]", "[data-tdis-accept]", "[data-tdis-label]", "[data-tdis-accept]"];
  for (let i = 0; i < presses.length; i++) {
    if (await ticked()) return true;
    if (!(await page.locator(there[i]!).count())) continue;
    await presses[i]!().catch(() => {});
    await page.waitForTimeout(400);
  }
  return ticked();
}

/** What the change page's boxes, words and buttons look like, for the log when the box can't be ticked. */
const describeTerms = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const clean = (html: string) => html.replace(/\s+/g, " ").slice(0, 700);
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=checkbox], [role=checkbox], [class*=chkbox], [class*=checkbox]")).slice(0, 6);
    const words = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter(
      (e) => /accept|terms|conditions/i.test(e.textContent ?? "") && !/^(SCRIPT|STYLE)$/.test(e.tagName) && !Array.from(e.children).some((k) => /accept|terms|conditions/i.test(k.textContent ?? ""))
    ).slice(0, 5);
    const buttons = Array.from(document.querySelectorAll<HTMLElement>("a, button, input[type=submit], input[type=button], div[onclick]")).filter((e) => /reissue|buy|complete/i.test((e.textContent ?? "") + ((e as HTMLInputElement).value ?? ""))).slice(0, 5);
    return `frames ${window.frames.length} | boxes: ${boxes.map((e) => clean(e.parentElement?.outerHTML ?? e.outerHTML)).join(" ## ") || "none"} | words: ${words.map((e) => clean(e.parentElement?.outerHTML ?? e.outerHTML)).join(" ## ") || "none"} | buttons: ${buttons.map((e) => clean(e.outerHTML).slice(0, 250)).join(" ## ") || "none"}`.slice(0, 7000);
  });

/** The rows of the Flight Details table, as text cells, with whether each has a usable tick box. Innermost rows only: Air Peace nests the table in another one. */
export async function flightRows(page: Page): Promise<{ cells: string[]; hasBox: boolean }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("tr")).filter((tr) => !tr.querySelector("tr"))
      .map((tr) => {
        const box = tr.querySelector<HTMLInputElement>("input[type=checkbox]");
        return {
          cells: Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").replace(/\s+/g, " ").trim()),
          hasBox: !!box && !box.disabled && (box as HTMLElement).offsetParent !== null,
        };
      })
      .filter((r) => r.cells.some((c) => /^[A-Z0-9]{2}\d{2,5}$/.test(c)) && r.cells.some((c) => /^\d{2}\/\d{2}\/\d{4}$/.test(c)))
  );
}

async function tickFlight(page: Page, index: number): Promise<void> {
  const ok = await page.evaluate((i) => {
    const rows = Array.from(document.querySelectorAll("tr")).filter((tr) => !tr.querySelector("tr")).filter((tr) => {
      const cells = Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").trim());
      return cells.some((c) => /^[A-Z0-9]{2}\d{2,5}$/.test(c)) && cells.some((c) => /^\d{2}\/\d{2}\/\d{4}$/.test(c));
    });
    const box = rows[i]?.querySelector<HTMLInputElement>("input[type=checkbox]");
    if (!box) return false;
    if (!box.checked) box.click();
    return box.checked;
  }, index);
  if (!ok) throw new Error("Couldn't tick the flight to change.");
}

/** A link or button by its words; the portal's own buttons are <div onclick> with a picture and a label (Air Peace, 2026-12-22). */
export async function clickText(page: Page, text: RegExp, what: string, inMain = false): Promise<void> {
  const scope = inMain ? page.locator("form, main, body").last() : page.locator("body");
  const el = scope.locator("a, button, input[type=button], input[type=submit], div[onclick]", { hasText: text }).filter({ visible: true }).last();
  if (await el.count()) {
    await el.click({ timeout: 15_000 });
    return;
  }
  const clicked = await page.evaluate(
    ({ src, last }) => {
      const re = new RegExp(src, "i");
      const all = Array.from(document.querySelectorAll<HTMLElement>("a, button, input[type=button], input[type=submit], div[onclick]")).filter(
        (e) => re.test((e.textContent || (e as HTMLInputElement).value || "").trim()) && e.offsetParent !== null
      );
      const match = last ? all[all.length - 1] : all[0];
      match?.click();
      return !!match;
    },
    { src: text.source, last: inMain }
  );
  if (!clicked) throw new Error(`Couldn't find ${what}`);
}

/**
 * Which of the page's lists are From and To. The page can hold other airport
 * lists too (Air Peace: depPort, arrPort and depPortExt, 2026-12-23), so each is
 * told by its name, by showing the ticket's own airport, by being visible and by
 * its place. Read before anything is changed. -1: not found.
 */
async function findAirportLists(page: Page, was: [string, string] | null): Promise<[number, number]> {
  // No helper functions inside: the page code stays one plain function (a bundler's name helpers don't exist in the page).
  return page.evaluate((was) => {
    const names = [/dep|from|orig/i, /arr|dest|toPort/i];
    const all = Array.from(document.querySelectorAll<HTMLSelectElement>("select"));
    const lists = all.filter((s) => Array.from(s.options).some((o) => /^[A-Z]{3}\s*-\s*\S/i.test(o.text.trim())));
    const found: [number, number] = [-1, -1];
    for (let end = 0; end < 2; end++) {
      let top = 2; // at least two signs that it is this one
      for (let i = 0; i < lists.length; i++) {
        const sel = lists[i]!;
        const at = all.indexOf(sel);
        if (end === 1 && at === found[0]) continue;
        const shown = (sel.options[sel.selectedIndex]?.text ?? "").trim().toUpperCase();
        const name = sel.id + " " + sel.name;
        const score =
          (names[end]!.test(name) ? 4 : 0) - (names[1 - end]!.test(name) && !names[end]!.test(name) ? 6 : 0) +
          (sel.offsetParent !== null ? 2 : 0) + (was && shown.startsWith(was[end]!) ? 2 : 0) - (was && shown.startsWith(was[1 - end]!) ? 4 : 0) + (i === end ? 1 : 0);
        if (score > top) {
          top = score;
          found[end] = at;
        }
      }
    }
    return found;
  }, was);
}

/** The airport a list has chosen now, as its code. */
const chosenAirport = (page: Page, index: number): Promise<string> =>
  page.evaluate((i) => {
    const sel = document.querySelectorAll<HTMLSelectElement>("select")[i];
    const text = (sel?.options[sel.selectedIndex]?.text ?? "").trim().toUpperCase();
    return /^[A-Z]{3}\b/.test(text) ? text.slice(0, 3) : (sel?.value ?? "").trim().toUpperCase();
  }, index);

/**
 * Chooses an airport in one list. A plain list has every airport in it; Air
 * Peace's are styled boxes whose real list is hidden and holds only the airport
 * chosen (2026-12-23), so the box's own list is asked, and failing that the box
 * is opened, typed in and clicked as a person does.
 */
async function chooseAirport(page: Page, index: number, airport: string): Promise<boolean> {
  // An airport with two codes (Anambra: ANA, CHE): whichever this list has.
  for (const code of airlineCodes(airport)) if (await chooseCode(page, index, code)) return true;
  return false;
}

async function chooseCode(page: Page, index: number, code: string): Promise<boolean> {
  if ((await chosenAirport(page, index)) === code) return true;
  await page.evaluate(
    ({ index, code }) => {
      type Box = { options?: Record<string, Record<string, unknown>>; setValue?: (v: string) => void };
      const sel = document.querySelectorAll<HTMLSelectElement>("select")[index] as (HTMLSelectElement & { selectize?: Box; tomselect?: Box }) | undefined;
      if (!sel) return;
      const jq = (window as unknown as { jQuery?: (el: Element) => { trigger: (e: string) => unknown } }).jQuery;
      const opt = Array.from(sel.options).find((o) => o.value.toUpperCase() === code || new RegExp("^" + code + "\\b", "i").test(o.text.trim()));
      const box = sel.selectize ?? sel.tomselect;
      if (box?.options && box.setValue) {
        const key = Object.keys(box.options).find((k) => k.toUpperCase() === code || Object.values(box.options![k] ?? {}).some((v) => typeof v === "string" && new RegExp("^" + code + "\\s*-", "i").test(v.trim())));
        if (key) box.setValue(key);
      } else if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        if (jq) jq(sel).trigger("change");
      }
    },
    { index, code }
  );
  if ((await chosenAirport(page, index)) === code) return true;

  const box = page.locator("select").nth(index).locator("xpath=following-sibling::*[1]");
  if (!(await box.isVisible().catch(() => false))) return false;
  await box.click({ timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const option = page
    .locator("li, [role=option], [data-value], .option, .dropdown-item")
    .filter({ hasText: new RegExp(`^\\s*${code}\\s*-`, "i") })
    .filter({ visible: true })
    // Not the airport already shown in the other box.
    .and(page.locator(":not(.item):not(.select2-selection__choice)"))
    .first();
  if (!(await option.isVisible().catch(() => false))) {
    await page.keyboard.type(code, { delay: 80 }); // some boxes fetch the airports as you type
    await option.waitFor({ state: "visible", timeout: 4_000 }).catch(() => {});
  }
  if (await option.isVisible().catch(() => false)) await option.click({ timeout: 5_000 }).catch(() => {});
  else await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(500);
  return (await chosenAirport(page, index)) === code;
}

/** What the lists and the boxes over them look like, for the log when an airport can't be chosen. */
const describeLists = (page: Page): Promise<string> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLSelectElement>("select"))
      .map((s, i) => {
        const b = s as HTMLSelectElement & { selectize?: { options?: object }; tomselect?: { options?: object } };
        const own = b.selectize ?? b.tomselect;
        return `#${i} ${s.id || s.name} class="${s.className}" shows "${s.options[s.selectedIndex]?.text.trim() ?? ""}" (${s.options.length}) box=${b.selectize ? "selectize" : b.tomselect ? "tomselect" : "other"} ${own ? Object.keys(own.options ?? {}).slice(0, 30).join(",") : ""} next=${(s.nextElementSibling?.outerHTML ?? "").replace(/\s+/g, " ").slice(0, 350)}`;
      })
      .join(" | ")
      .slice(0, 3500)
  );

/**
 * The Change Flight form: From, To ("ABV - Abuja"), One way, Departure Date (dd/mm/yyyy).
 * Add Flight (a rebook) is the same form, but it opens on the portal's own
 * route and on Round trip: `was` is null then, and One way must take.
 */
export async function fillChangeSearch(page: Page, from: string, to: string, dateISO: string, NAME: string, was: [string, string] | null): Promise<void> {
  const PAGE = was ? "Change Flight" : "Add Flight";
  const lists = await findAirportLists(page, was);
  const codes = [from, to];
  for (let end = 0; end < 2; end++) {
    const code = codes[end]!;
    let ok = lists[end]! >= 0 && (await chooseAirport(page, lists[end]!, code));
    // The To list is rebuilt for the chosen From: it can take a moment to offer the airport.
    for (let i = 0; !ok && lists[end]! >= 0 && i < 3; i++) {
      await page.waitForTimeout(1_000);
      ok = await chooseAirport(page, lists[end]!, code);
    }
    if (!ok) {
      console.log(`[crane-reschedule] ${NAME} ${PAGE} lists (${lists.join(",")}): ${await describeLists(page).catch(() => "unreadable")}`);
      throw new Error(`${NAME}'s ${PAGE} page didn't let me choose ${code} under ${end === 0 ? "From" : "To"}${was ? ` (ticket ${was.join("-")})` : ""}, so I stopped. Nothing was changed.`);
    }
    if (code !== was?.[end]) await page.waitForTimeout(1_500);
  }
  // Filling To mustn't have put From back, or the other way round.
  const now = [await chosenAirport(page, lists[0]), await chosenAirport(page, lists[1])];
  if (!sameAirport(from, now[0]!) || !sameAirport(to, now[1]!)) throw new Error(`${NAME}'s ${PAGE} page shows ${now.join("-")} instead of ${from}-${to}, so I stopped. Nothing was changed.`);
  const { date, oneWay } = await page.evaluate((date) => {
    const jq = (window as unknown as { jQuery?: (el: Element) => { trigger: (e: string) => unknown } }).jQuery;
    const oneWay = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=radio]")).find((r) =>
      /one\s*way/i.test((r.parentElement?.textContent ?? "") + (r.nextSibling?.textContent ?? "") + r.value)
    );
    if (oneWay && !oneWay.checked) oneWay.click();
    const dep = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=text], input:not([type])")).find(
      (inp) => /^\d{2}\/\d{2}\/\d{4}$/.test(inp.value) && inp.offsetParent !== null
    );
    if (dep) {
      dep.value = date;
      dep.dispatchEvent(new Event("input", { bubbles: true }));
      dep.dispatchEvent(new Event("change", { bubbles: true }));
      if (jq) jq(dep).trigger("change");
    }
    return { date: dep?.value ?? null, oneWay: !!oneWay?.checked };
  }, isoToDmy(dateISO));
  if (!was && !oneWay) throw new Error(`${NAME}'s Add Flight page didn't take One way, so I stopped. Nothing was changed.`);
  if (date !== isoToDmy(dateISO)) throw new Error(`${NAME}'s ${PAGE} page didn't take the date, so I stopped.`);
  await page.waitForTimeout(800);
}

/**
 * The change's price page from the top down to "Payment Method - Total Amount"
 * (TDIS's own picture, 2026-12-23), or to the end of the TOTAL table when that
 * line isn't there. The payment choices below it stay out.
 */
async function changePicture(page: Page): Promise<Buffer> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const bottom = await page.evaluate(() => {
    const tables = Array.from(document.querySelectorAll("table")).filter((t) => /Exchanged/i.test(t.textContent ?? ""));
    const amounts = Array.from(document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, p, span, label, div")).filter(
      (e) => /^\s*Payment Method\s*-\s*Total Amount\s*:[^\n]*NGN\s*$/i.test(e.innerText ?? "") && e.offsetParent !== null
    );
    // The portal's footer is stuck to the window: it would cover part of the picture.
    for (const e of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      if (getComputedStyle(e).position === "fixed" && e.getBoundingClientRect().top > window.innerHeight / 2) e.style.visibility = "hidden";
    }
    const t = amounts[amounts.length - 1] ?? tables[tables.length - 1];
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return r.bottom + window.scrollY;
  });
  const width = page.viewportSize()?.width ?? 1400;
  if (!bottom) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: Math.ceil(bottom) + 16 } });
}

/**
 * After the reissue, as TDIS cropped it (1M340A, 2026-12-23): the logo, each
 * passenger's bar, flight and new ticket number, down to the buttons under
 * them, cut on the right just before the fare column. A price anywhere else is
 * cut off below, or blanked.
 */
export async function reissuedPicture(page: Page): Promise<Buffer> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const cut = await page.evaluate(() => {
    const texts: { text: string; el: HTMLElement; left: number; right: number; top: number; bottom: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || !n.parentElement || n.parentElement.offsetParent === null) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width && r.height) texts.push({ text, el: n.parentElement, left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY });
    }
    // The passenger's bar ("NAME | MR | Adult | 1M340A") and the ticket numbers say where the ticket is.
    const bars = texts.filter((t) => /\|\s*(?:Adult|Child|Infant)\b/i.test(t.text));
    const numbers = texts.filter((t) => /^\d{3}[ -]?\d{10}$/.test(t.text));
    const marks = [...bars, ...numbers];
    if (!marks.length) return null;
    let ticketRight = 0;
    for (const bar of bars) {
      let block = bar.el;
      while (getComputedStyle(block).display.startsWith("inline") && block.parentElement) block = block.parentElement;
      ticketRight = Math.max(ticketRight, bar.right, Math.min(block.getBoundingClientRect().right + window.scrollX, bar.left + 1000));
    }
    const ticketTop = Math.min(...marks.map((t) => t.top));
    const ticketBottom = Math.max(...marks.map((t) => t.bottom));

    const money = texts.filter((t) => /(?:^|[^\d.])\d[\d,]*\.\d{2}(?![\d.])|\bNGN\b|^(?:TICKET BASE|BASE FARE|FARE$|EQUIV|SURCHARGES|TOTAL)/i.test(t.text) && !/^FARE BASIS/i.test(t.text));
    // The whole fare column round each: its labels stand left of the amounts.
    const columns = new Set<HTMLElement>();
    for (const m of money) {
      let part = m.el;
      while (part.parentElement && part.parentElement !== document.body && !marks.some((k) => part.parentElement!.contains(k.el))) part = part.parentElement;
      columns.add(marks.some((k) => part.contains(k.el)) ? m.el : part);
    }
    const width = document.documentElement.clientWidth;
    let right = width;
    let bottom = document.documentElement.scrollHeight;
    let where = "none";
    for (const column of Array.from(columns)) {
      const inside = texts.filter((t) => column.contains(t.el));
      if (!inside.length) continue;
      const left = Math.min(...inside.map((t) => t.left));
      const top = Math.min(...inside.map((t) => t.top));
      if (left > Math.max(...marks.map((t) => t.right)) && left > width * 0.4 && Math.max(...inside.map((t) => t.bottom)) > ticketTop) {
        right = Math.min(right, left - 10);
        where = "beside";
      } else if (top > ticketBottom) {
        bottom = Math.min(bottom, top - 10);
        if (where === "none") where = "under";
      } else {
        column.style.visibility = "hidden";
        where = "blanked";
      }
    }
    // Down to the buttons under the ticket; never into the parts about money.
    const buttons = texts.filter((t) => t.top > ticketBottom && /^(?:Print All Documents|Manage Booking|New Reservation)$/i.test(t.text));
    if (buttons.length) bottom = Math.min(bottom, Math.max(...buttons.map((t) => t.bottom)) + 30);
    const stop = texts.find((t) => t.top > ticketTop && /Fare Construction|Ticket Time Limit|Price Breakdown|Payment (?:Method|Summary)/i.test(t.text));
    if (stop) bottom = Math.min(bottom, stop.top - 10);
    return { right: Math.round(right), bottom: Math.round(bottom), ticketRight: Math.round(ticketRight), where, tickets: numbers.length };
  });
  console.log(`[crane-reschedule] reissued picture: ${cut ? JSON.stringify(cut) : "no ticket seen on the page"}`);
  if (!cut || cut.bottom < 120 || cut.right < 200) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: cut.right, height: cut.bottom } });
}

