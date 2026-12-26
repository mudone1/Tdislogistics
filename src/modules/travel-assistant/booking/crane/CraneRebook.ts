import type { Page } from "playwright";
import { isAbroad } from "../../core/nigerianAirports";
import { holdPicture, readHoldPage, settled, type AirPeacePlan } from "../airpeace/AirPeaceBookOnHold";
import { readAvailability } from "../airpeace/AirPeaceSearch";
import { readPortalPage, requireSignedIn } from "../airpeace/savedSession";
import { RebookStopError } from "../rebookErrors";
import { SeatsShortError } from "../SeatsShortError";
import type { BookOnHoldRequest, BookOnHoldResult, BookingStageName } from "../vars-platform/VarsBookOnHold";
import { cabinFares, parseClassRow, type ClassRow, type FareCabin } from "./craneFares";
import { CRANE_PORTALS, type CraneAirline } from "./cranePortals";
import { bookingSeats, clickText, fillChangeSearch, flightRows, flightsAtTime, openPnr, readTicketLegs } from "./CraneReschedule";

// "rebook": an expired hold put back on its own PNR (Air Peace, Aero, Ibom,
// Arik), from a TDIS screen recording on Arik (1ABCD2, 2026-12-26):
//   the PNR in the "PNR or Ticket" box -> the booking: "Canceled PNR", "No
//     flights were found", the passengers still on it
//   Flight Options: Reason "voluntary", "Add Flight"
//   Add Flight: the old route, One way (it opens on Round trip), the old date, Search
//   the flight, its class row, the price, CONTINUE -> back on the booking with
//     the flight HK and a new Option Date: the seat is held from here
//   "Fare Quote Sell" -> TicketPreview: the price and the ticket time limit
// The robot stops there, as on an ordinary hold: never the payment or Buy.
//
// The class (TDIS): the same as before, else the next one up; a cheaper one
// that is open is welcome. That is the cabin's cheapest open class with a seat
// for everyone. Economy stays economy and business stays business.
//
// Not run against the live portal yet.

/** What the booking page says: ready to rebook, or why not. */
export function readRebookState(text: string, flights: number): "ready" | "on_hold" | "issued" | "unknown" {
  // A 13-digit ticket number; a phone number (234...) has 13 digits too.
  const tickets = Array.from(text.matchAll(/\b(\d{3})[ -]?\d{10}\b/g)).filter((m) => m[1] !== "234");
  if (tickets.length) return "issued";
  if (flights > 0) return "on_hold";
  return /Cancell?ed\s+PNR/i.test(text) || /No flights? (?:were|was) found/i.test(text) ? "ready" : "unknown";
}

/** "Option Date 26/12/2026 10:13" (Lagos time) as ISO; null when not shown. */
export function readOptionDate(text: string): string | null {
  const m = /Option Date\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}):(\d{2})/i.exec(text);
  return m ? new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]) - 1, Number(m[5]))).toISOString() : null;
}

/** The fare a rebook takes: one class for the whole booking, as it is one PNR. Null: none has enough seats. */
export function rebookFare(rows: ClassRow[], cabin: FareCabin, seats: number, airline: CraneAirline, onlyClass?: string | null, abroad = false): ClassRow | null {
  return cabinFares(rows, cabin, airline, onlyClass, abroad).find((r) => r.seats >= seats) ?? null;
}

export async function rebookCraneHold(
  page: Page,
  airline: CraneAirline,
  request: BookOnHoldRequest,
  plan: AirPeacePlan,
  stage: (s: BookingStageName) => Promise<void>
): Promise<BookOnHoldResult> {
  const NAME = CRANE_PORTALS[airline].name;
  const LOG = `${CRANE_PORTALS[airline].configModule}-rebook`;
  const pnr = request.rebookPnr!.trim().toUpperCase();
  const { origin: from, destination: to, departureDate: date } = request;
  if (request.returnDate) throw new Error(`${pnr}: a return booking isn't put back on its own PNR by the bot.`);
  const said: string[] = [];
  page.on("dialog", (d) => {
    said.push(d.message());
    // "Are you sure You want to ... flight ?" only opens the next page. Never anything about paying, cancelling or issuing.
    const go = /sure|want to/i.test(d.message()) && /flight/i.test(d.message()) && !/cancel|delete|remove|pay|buy|issue/i.test(d.message());
    (go ? d.accept() : d.dismiss()).catch(() => {});
  });

  // --- The expired booking ---
  await openPnr(page, pnr, NAME, LOG);
  const bookingText = await page.locator("body").innerText();
  const state = readRebookState(bookingText, (await flightRows(page)).length);
  if (state === "issued") throw new RebookStopError("issued", `${pnr} shows a ticket number on ${NAME}`);
  if (state === "on_hold") throw new RebookStopError("on_hold", `${pnr} still has a flight on it on ${NAME}`, readOptionDate(bookingText));
  if (state === "unknown") throw new Error(`${pnr}: the booking page didn't say it was cancelled or that no flights were found, so I stopped. Nothing was changed.`);
  const seats = Math.max(plan.seats, bookingSeats(bookingText));

  // --- Add Flight ---
  const reason = page.locator("#cancelReason");
  if (await reason.count()) await reason.first().fill("voluntary").catch(() => {});
  await clickText(page, /^\s*Add Flight\s*$/i, `${NAME}'s Add Flight button`);
  const opened = await page.waitForURL(/SegChangeSearch/i, { timeout: 30_000 }).then(() => true, () => false);
  if (!opened) throw new Error(`${NAME} didn't open Add Flight for ${pnr}${said.length ? `: ${said.join(" ")}` : "."}`);
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await fillChangeSearch(page, from, to, date, NAME, null);
  await Promise.all([page.waitForURL(/Availability/i, { timeout: 45_000 }).catch(() => {}), clickText(page, /^\s*Search\s*$/i, "the Search button", true)]);
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  requireSignedIn(await readPortalPage(page), NAME);
  await settled(page, 20_000);

  // --- The same flight, and its class ---
  const flights = await readAvailability(page, { from, to, dateISO: date });
  if (!flights.length) throw new Error(`No ${NAME} ${from}-${to} flight on ${date}.`);
  const candidates = flightsAtTime(flights, request.preferredDepartureTime ?? null);
  if (!candidates.length) {
    throw new Error(`No ${NAME} ${from}-${to} flight at ${request.preferredDepartureTime ?? "the old time"} on ${date}. Flights shown: ${flights.map((f) => `${f.flightNo} ${f.departs.slice(11, 16)}`).join(", ")}`);
  }
  let pick: { flightNo: string; time: string; row: ClassRow; index: number } | null = null;
  let most = 0; // the most seats any one class has
  for (const f of candidates) {
    const listed = page.locator(".flight").filter({ hasText: `${f.flightNo} |` }).first();
    await listed.locator("[id^=flightDetail_][id$=_collapsed]").first().click().catch(() => {});
    const lines = listed.locator(".flight-detail-row");
    await lines.first().waitFor({ state: "attached", timeout: 20_000 });
    const read = (await lines.allTextContents()).map(parseClassRow);
    const rows = read.filter((r): r is ClassRow => r != null);
    console.log(`[${LOG}] ${pnr} ${f.flightNo}: ${rows.map((r) => `${r.cls}${r.seats}=${r.price}`).join(" ")}`);
    if (!rows.length) throw new Error(`Couldn't read the classes of ${f.flightNo} on ${NAME}, so I stopped. Nothing was changed.`);
    const abroad = isAbroad(from, to);
    const row = rebookFare(rows, plan.cabin, seats, airline, plan.fareClass, abroad);
    if (row) {
      pick = { flightNo: f.flightNo, time: f.departs.slice(11, 16), row, index: read.indexOf(row) };
      break;
    }
    most = Math.max(most, ...cabinFares(rows, plan.cabin, airline, plan.fareClass, abroad).map((r) => r.seats));
  }
  if (!pick) throw new SeatsShortError("cabin", most, plan.cabin === "ECONOMY" ? "ECONOMY" : "BUSINESS");
  const { row: chosen, flightNo } = pick;
  const block = page.locator(".flight").filter({ hasText: `${flightNo} |` }).first();
  const line = block.locator(".flight-detail-row").nth(pick.index);
  await line.locator("text=/NGN/").filter({ visible: true }).last().click({ timeout: 15_000 });
  const inRow = line.locator(`input[type=submit][value='${chosen.priceText}']`);
  const price = (await inRow.count()) ? inRow.first() : block.locator(`input[type=submit][value='${chosen.priceText}']`).first();
  await price.waitFor({ state: "visible", timeout: 15_000 });
  await price.click();
  await page.waitForTimeout(1_500);
  await page.locator("#btnContinue").waitFor({ state: "visible", timeout: 15_000 });
  await stage("FLIGHT_FOUND");

  // --- CONTINUE puts the flight on the booking: the seat is held from here ---
  await stage("CREATING_HOLD");
  console.log(`[${LOG}] ${pnr}: adding ${flightNo} ${date} ${pick.time} class ${chosen.cls}`);
  await Promise.all([page.waitForURL(/RezvEdit|TicketPreview|RezvPaxEntry/i, { timeout: 60_000 }).catch(() => {}), page.locator("#btnContinue").click({ noWaitAfter: true })]);
  const check = `Please check ${pnr} on ${NAME} before trying again: the seat may be held.`;
  try {
    let optionDate: string | null = null;
    if (!/TicketPreview/i.test(page.url())) {
      if (!/RezvEdit/i.test(page.url())) throw new Error(`${NAME} didn't go back to the booking after CONTINUE${said.length ? ` (${said.join(" ")})` : ""}`);
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      await settled(page, 20_000);
      optionDate = readOptionDate(await page.locator("body").innerText());
      const legs = readTicketLegs(await flightRows(page));
      if (!legs.some((l) => l.flight === flightNo.replace("-", "") && l.date === date.split("-").reverse().join("/"))) {
        throw new Error(`${flightNo} isn't on the booking after CONTINUE${said.length ? ` (${said.join(" ")})` : ""}`);
      }
      await clickText(page, /^\s*Fare Quote Sell\s*$/i, `${NAME}'s Fare Quote Sell button`);
      await page.waitForURL(/TicketPreview/i, { timeout: 60_000 });
    }
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    await page.getByText(/Ticket Time Limit/i).first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
    await settled(page);
    const text = await page.locator("body").innerText();
    const hold = readHoldPage(text);
    if (hold.pnr && hold.pnr !== pnr) throw new Error(`the price page shows ${hold.pnr}, not ${pnr}`);
    if (hold.total == null) throw new Error("the price page didn't show the total");
    console.log(`[${LOG}] ${pnr}: held again, total ${hold.total}, time limit ${hold.timeLimit ?? optionDate}`);
    await fullWindow(page);
    const screenshot = await holdPicture(page).catch((err) => {
      console.warn(`[${LOG}] picture failed:`, err);
      return null;
    });
    return { pnr, holdExpiresAt: hold.timeLimit ?? optionDate, totalPayable: hold.total, currency: "NGN", raw: text.replace(/[ \t]+/g, " ").slice(0, 4000), screenshot };
  } catch (err) {
    throw new Error(`${pnr}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}. ${check}`);
  }
}

/**
 * Arik's price page was 900 by 600 on a rebook (1ABCD2, 2026-12-26), and its
 * footer covered the total in the picture. Back to a first booking's window.
 * Set on the browser itself: setViewportSize does nothing when it believes the
 * size is already this one.
 */
export async function fullWindow(page: Page): Promise<void> {
  const size = () => page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`);
  try {
    const before = await size();
    if (before === "1400x1000") return;
    await page.setViewportSize({ width: 1400, height: 1000 });
    if ((await size()) !== "1400x1000") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
    }
    await page.waitForTimeout(500); // the page lays itself out again
    console.log(`[crane-rebook] window was ${before}, now ${await size()}`);
  } catch (err) {
    console.warn("[crane-rebook] couldn't widen the window:", err instanceof Error ? err.message.split("\n")[0] : err);
  }
}
