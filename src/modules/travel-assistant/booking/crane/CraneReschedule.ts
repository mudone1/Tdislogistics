import { chromium, type Page } from "playwright";
import { pickLegToChange, type RescheduleRequest } from "../../../booking-desk/rescheduleRequest";
import { parseFlightQuery } from "../../parser/parseFlightQuery";
import { botSessionFor, pickFlight, settled } from "../airpeace/AirPeaceBookOnHold";
import { readAvailability } from "../airpeace/AirPeaceSearch";
import { requireSignedIn, readPortalPage, StaffSignInNeeded } from "../airpeace/savedSession";
import type { RescheduleResult } from "../vars-platform/VarsReschedule";
import { CRANE_PORTALS, craneBrowserChannel, type CraneAirline } from "./cranePortals";
import { parseClassRow, type ClassRow } from "./craneFares";
import { craneSignIn, type CraneLogin } from "./craneSignIn";

// Rescheduling a ticket on the Crane agent portals (Air Peace, Aero, Ibom,
// Arik), from TDIS staff screen recordings of Air Peace (2026-12-22):
//   the PNR in the "PNR or Ticket Number" box, Search -> the booking
//   tick the flight under Flight Details, "Change Flight"
//   Change Flight: From / To, One way, Departure Date, Search
//   the flights that day: the flight, its class row, the price, CONTINUE
//   TicketPreview: the Exchanged / New table and its TOTAL, "I accepted",
//     "Approve changes and retrieve PNR" / "Buy and Complete Reissue"
// The class (TDIS, 2026-12-22): the ticket's own class when it has seats,
// else the next class above it; never a lower one (that downgrades the ticket).
// With an amount to pay the bot stops at that table: the picture goes to the
// group for advice with the amount. With nothing to pay it stops too and the
// control room is asked Y/N; only after a Y is the whole thing run again with
// confirmFree, ticking "I accepted" and pressing "Buy and Complete Reissue"
// (TDIS video 3), and only when the TOTAL still reads 0.00.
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
 * The fare for the new flight: the ticket's own class when it has a seat for
 * everyone, else the cheapest open fare above that class's price. Never a
 * cheaper one: that would downgrade the ticket (TDIS, 2026-12-22). Null when
 * nothing at or above the class is open.
 */
export function rescheduleFare(rows: ClassRow[], ticketClass: string, seats: number): ClassRow | null {
  const sorted = [...rows].sort((a, b) => a.price - b.price);
  const own = sorted.filter((r) => r.cls === ticketClass);
  const openOwn = own.find((r) => r.seats >= seats);
  if (openOwn) return openOwn;
  if (own.length === 0) throw new Error(`Class ${ticketClass} isn't sold on that flight, so I didn't pick another one. Please check it.`);
  const floor = own[0]!.price;
  return sorted.find((r) => r.cls !== ticketClass && r.price > floor && r.seats >= seats) ?? null;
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

const isoToDmy = (iso: string) => iso.split("-").reverse().join("/");

export async function rescheduleCraneTicket(
  airline: CraneAirline,
  credentials: CraneLogin,
  pnrRaw: string,
  request: RescheduleRequest,
  confirmFree = false
): Promise<RescheduleResult> {
  const NAME = CRANE_PORTALS[airline].name;
  const LOG = log(airline);
  const pnr = pnrRaw.trim().toUpperCase();
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    let page = await botSessionFor(browser, airline, credentials.username);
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
      else if (confirmFree && /sure|confirm|continue|proceed/i.test(d.message())) d.accept().catch(() => {});
      else d.dismiss().catch(() => {});
    });

    // --- The booking ---
    await openPnr(page, pnr, NAME, LOG);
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
    await fillChangeSearch(page, from, to, request.date, NAME);
    await Promise.all([page.waitForURL(/Availability/i, { timeout: 45_000 }).catch(() => {}), clickText(page, /^\s*Search\s*$/i, "the Search button", true)]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    requireSignedIn(await readPortalPage(page), NAME);
    await settled(page, 20_000);

    // --- The flight and its class ---
    const flights = await readAvailability(page, { from, to, dateISO: request.date });
    if (!flights.length) throw new Error(`No ${NAME} ${from}-${to} flight on ${request.date}.`);
    const times = flights.map((f) => f.departs.slice(11, 16));
    let flight = request.time ? pickFlight(flights, request.time) : flights.length === 1 ? flights[0]! : null;
    if (!flight) {
      console.log(`[${LOG}] ${pnr}: ${request.time ? `no flight at ${request.time}` : "no time given"} — asking the group (${times.join(", ")})`);
      return { status: "choose", times, date: request.date, route: `${from}-${to}` };
    }
    const block = page.locator(".flight").filter({ hasText: `${flight.flightNo} |` }).first();
    await block.locator("[id^=flightDetail_][id$=_collapsed]").first().click().catch(() => {});
    const rowsLocator = block.locator(".flight-detail-row");
    await rowsLocator.first().waitFor({ state: "attached", timeout: 20_000 });
    const rows = (await rowsLocator.allTextContents()).map(parseClassRow).filter((r): r is ClassRow => r != null);
    console.log(`[${LOG}] ${flight.flightNo}: ${rows.map((r) => `${r.cls}${r.seats}=${r.price}`).join(" ")} (ticket class ${leg.cls})`);
    const chosen = rescheduleFare(rows, leg.cls, seats);
    if (!chosen) throw new Error(`No seat in class ${leg.cls} or any class above it on ${flight.flightNo} ${flight.departs.slice(11, 16)}.`);
    const row = rowsLocator.filter({ hasText: chosen.basis }).first();
    await row.locator("text=/NGN/").last().click();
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
    const total = readExchangeTotal(await page.locator("body").innerText());
    console.log(`[${LOG}] ${pnr}: change total ${total ?? "not shown"}`);
    if (total == null) throw new Error(`${pnr}: couldn't read the change's TOTAL, so I stopped. ${said.join(" ")}`.trim());
    if (total > 0) return { status: "quote", amount: total, screenshot: await changePicture(page), flight: flightLine };

    const newFlight = `${from} - ${to} ${flightLine}`;
    if (!confirmFree) {
      console.log(`[${LOG}] ${pnr}: nothing to pay — asking the control room before reissuing`);
      return { status: "free", oldFlight: describe(leg), newFlight };
    }

    // --- Nothing to pay and the control room said Y: reissue ---
    const accepted = await page.evaluate(() => {
      const holder = Array.from(document.querySelectorAll<HTMLElement>("label, div, span")).find(
        (e) => /I accepted/i.test(e.textContent ?? "") && e.querySelector("input[type=checkbox]") && (e.textContent ?? "").length < 120
      );
      const box = holder?.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (!box) return false;
      if (!box.checked) box.click();
      return box.checked;
    });
    if (!accepted) throw new Error(`${pnr}: couldn't tick "I accepted" on the change page, so I stopped.`);
    const reissue = page.locator("a, button, input[type=submit], input[type=button]", { hasText: /Buy and Complete Reissue/i }).first();
    const reissueInput = page.locator("input[value*='Complete Reissue' i]").first();
    const button = (await reissue.count()) ? reissue : reissueInput;
    if (!(await button.count())) throw new Error(`${pnr}: no "Buy and Complete Reissue" button, so I stopped.`);
    if (readExchangeTotal(await page.locator("body").innerText()) !== 0) throw new Error(`${pnr}: the change no longer shows 0.00, so I stopped.`);
    await button.click();
    await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => {});
    await settled(page);
    const after = await page.locator("body").innerText();
    if (/Buy and Complete Reissue/i.test(after) && /Exchanged/i.test(after)) {
      throw new Error(`${pnr}: ${NAME} didn't complete the reissue. ${said.join(" ")}`.trim());
    }
    console.log(`[${LOG}] ${pnr}: reissued on ${flight.flightNo} ${flightLine}`);
    return { status: "done", screenshot: await reissuedPicture(page), flight: flightLine };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function openPnr(page: Page, pnr: string, NAME: string, LOG: string): Promise<void> {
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

/** The rows of the Flight Details table, as text cells, with whether each has a usable tick box. Innermost rows only: Air Peace nests the table in another one. */
async function flightRows(page: Page): Promise<{ cells: string[]; hasBox: boolean }[]> {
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
async function clickText(page: Page, text: RegExp, what: string, inMain = false): Promise<void> {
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

/** The Change Flight form: From, To ("ABV - Abuja"), One way, Departure Date (dd/mm/yyyy). */
async function fillChangeSearch(page: Page, from: string, to: string, dateISO: string, NAME: string): Promise<void> {
  // No helper functions inside: the page code stays one plain function (a bundler's name helpers don't exist in the page).
  const set = await page.evaluate(
    ({ from, to, date }) => {
      const jq = (window as unknown as { jQuery?: (el: Element) => { trigger: (e: string) => unknown } }).jQuery;
      const selects = Array.from(document.querySelectorAll<HTMLSelectElement>("select")).filter((s) =>
        Array.from(s.options).some((o) => /^[A-Z]{3}\s*-\s*\S/.test(o.text.trim()))
      );
      const got: (string | null)[] = [null, null];
      const codes = [from, to];
      for (let k = 0; k < 2; k++) {
        const sel = selects[k];
        if (!sel) continue;
        const code = codes[k]!;
        const opt = Array.from(sel.options).find((o) => {
          const t = o.text.trim().toUpperCase();
          return o.value.toUpperCase() === code || t.startsWith(code + " ") || t.startsWith(code + "-");
        });
        if (!opt) continue;
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        if (jq) jq(sel).trigger("change");
        got[k] = opt.text.trim();
      }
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
      return { gotFrom: got[0], gotTo: got[1], date: dep?.value ?? null, selects: selects.length };
    },
    { from, to, date: isoToDmy(dateISO) }
  );
  if (!set.gotFrom || !set.gotTo) {
    throw new Error(`${NAME}'s Change Flight page didn't take ${!set.gotFrom ? from : to} (found ${set.selects} airport lists), so I stopped.`);
  }
  if (set.date !== isoToDmy(dateISO)) throw new Error(`${NAME}'s Change Flight page didn't take the date, so I stopped.`);
  await page.waitForTimeout(800);
}

/** The change's price page from the top down to the end of the TOTAL table: what the group needs to advise. */
async function changePicture(page: Page): Promise<Buffer> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const bottom = await page.evaluate(() => {
    const tables = Array.from(document.querySelectorAll("table")).filter((t) => /Exchanged/i.test(t.textContent ?? ""));
    const t = tables[tables.length - 1];
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return r.bottom + window.scrollY;
  });
  const width = page.viewportSize()?.width ?? 1400;
  if (!bottom) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: Math.ceil(bottom) + 16 } });
}

/** After the reissue: the page down to the flights, without the money parts. */
async function reissuedPicture(page: Page): Promise<Buffer> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const bottom = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>("table, div")).find((e) => /Fare Construction|Ticket Time Limit|Price Breakdown/i.test(e.textContent ?? "") && e.children.length < 6);
    return el ? el.getBoundingClientRect().top + window.scrollY : null;
  });
  const width = page.viewportSize()?.width ?? 1400;
  if (!bottom) return page.screenshot({ fullPage: true });
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: Math.ceil(bottom) } });
}

