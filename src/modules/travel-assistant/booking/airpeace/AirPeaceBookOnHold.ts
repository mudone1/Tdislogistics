import { chromium, type Locator, type Page } from "playwright";
import { BookingCancelledError } from "../BookingCancelledError";
import type {
  BookOnHoldCredentials,
  BookOnHoldRequest,
  BookOnHoldResult,
  BookingStageName,
  OnBookingStage,
} from "../vars-platform/VarsBookOnHold";
import { craneSignIn } from "../crane/craneSignIn";
import { craneBrowserChannel } from "../crane/cranePortals";
import { StaffSignInNeeded } from "./savedSession";
import { searchAirPeace, type AirPeaceFlight } from "./AirPeaceSearch";

/**
 * Air Peace on hold through its agent portal (book-airpeace.crane.aero), in
 * Microsoft Edge, as TDIS asked (2026-12-21). Checked live that night with a
 * test hold (PNR 1M2DH6):
 *   Availability: open the flight, open the cheapest class with seats, pick
 *   its price, CONTINUE -> Passengers: contact + each passenger, CONTINUE.
 * That CONTINUE creates the hold: the next page (TicketPreview) shows the PNR,
 * the total and the "Ticket Time Limit" (about an hour). The robot stops
 * there: it never touches the discounts, the payment method or Buy Ticket.
 *
 * Adults only for now: the child and infant fields haven't been seen yet, so a
 * booking with them stops before anything is saved. One-way, one flight.
 */

const LOG = "airpeace-book";
const NAME = "Air Peace";

export interface ClassRow {
  cls: string; // "T"
  basis: string; // "TOWDOM"
  seats: number; // 0 when closed ("C")
  price: number; // 116400
  priceText: string; // "116,400.00 NGN"
}

/** "Class T Fare Basis TOWDOM Seat Availability 9 Baggage Allowance 20KG from 116,400.00 NGN" */
export function parseClassRow(text: string): ClassRow | null {
  const t = text.replace(/\s+/g, " ");
  const m = /Class\s+([A-Z])\b.*?Fare Basis\s+([A-Z0-9]+).*?Seat Availability\s+([0-9]+|[A-Z])\b.*?([\d,]+\.\d{2})\s*NGN/.exec(t);
  if (!m) return null;
  const seats = /^\d+$/.test(m[3]!) ? Number(m[3]) : 0;
  return { cls: m[1]!, basis: m[2]!, seats, price: Number(m[4]!.replace(/,/g, "")), priceText: `${m[4]} NGN` };
}

/** The cheapest class with a seat for everyone, or null. */
export function cheapestOpenClass(rows: ClassRow[], seatsNeeded: number): ClassRow | null {
  return rows.filter((r) => r.seats >= seatsNeeded).sort((a, b) => a.price - b.price)[0] ?? null;
}

const hhmm = (iso: string) => iso.slice(11, 16);

/** The flight at the asked time ("07:00" or "7am"), else the cheapest (earliest first). */
export function pickFlight(flights: AirPeaceFlight[], time?: string | null): AirPeaceFlight | null {
  const direct = flights.filter((f) => f.stops === 0);
  const pool = direct.length ? direct : flights;
  const want = normaliseTime(time);
  if (want) return pool.find((f) => hhmm(f.departs) === want) ?? null;
  return [...pool].sort((a, b) => a.fare - b.fare || a.departs.localeCompare(b.departs))[0] ?? null;
}

function normaliseTime(time?: string | null): string | null {
  const t = time?.trim().toLowerCase();
  if (!t) return null;
  const m = /^(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export interface HoldPage {
  pnr: string | null;
  total: number | null;
  /** ISO; the portal shows Lagos time (UTC+1). */
  timeLimit: string | null;
}

/** Reads the TicketPreview page: "TDIS TEST | MR | Adult | 1M2DH6", "TOTAL 122,100.00 NGN", "Ticket Time Limit 21.Dec.2026 - 22:59". */
export function readHoldPage(text: string): HoldPage {
  const pnr = /\|\s*(?:Adult|Child|Infant)\s*\|\s*(?:(?:CHLD|INFT?)\s*\|\s*)?([A-Z0-9]{5,8})\b/i.exec(text)?.[1]?.toUpperCase() ?? null;
  const totalText = /Total Amount\s*:\s*([\d,]+(?:\.\d+)?)/i.exec(text)?.[1] ?? /\bTOTAL\s+([\d,]+\.\d{2})\s*NGN/.exec(text)?.[1];
  const total = totalText ? Number(totalText.replace(/,/g, "")) : null;
  const tl = /Ticket Time Limit\s+(\d{1,2})\.([A-Za-z]{3})\.(\d{4})\s*-\s*(\d{1,2}):(\d{2})/.exec(text);
  let timeLimit: string | null = null;
  if (tl) {
    const month = MONTHS.indexOf(tl[2]!.toUpperCase());
    if (month >= 0) timeLimit = new Date(Date.UTC(Number(tl[3]), month, Number(tl[1]), Number(tl[4]) - 1, Number(tl[5]))).toISOString();
  }
  return { pnr, total: Number.isFinite(total) ? total : null, timeLimit };
}

/** Title box: MR / MRS / MISS. */
export function craneTitle(title: string): { title: "MR" | "MRS" | "MISS"; gender: "M" | "F" } {
  const t = title.trim().toUpperCase().replace(/\./g, "");
  if (t === "MRS") return { title: "MRS", gender: "F" };
  if (t === "MISS" || t === "MS") return { title: "MISS", gender: "F" };
  return { title: "MR", gender: "M" };
}

/** The phone box has +234 already: local digits, no leading 0 or 234. */
export function localPhone(phone: string): string {
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("234")) d = d.slice(3);
  return d.replace(/^0+/, "");
}

/** "1990-05-01" -> "01/05/1990" */
const dmy = (iso: string) => iso.split("-").reverse().join("/");

function plainMessage(err: unknown): Error {
  if (err instanceof StaffSignInNeeded) return new Error(err.message);
  return err instanceof Error ? err : new Error(String(err));
}

export async function bookAirPeaceOnHold(
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage?: OnBookingStage,
  _forceFreshLogin?: boolean,
  isCancelled?: () => Promise<boolean>
): Promise<BookOnHoldResult> {
  const others = request.additionalPassengers ?? [];
  if (others.some((p) => p.type === "CHILD" || p.type === "INFANT")) {
    throw new Error(`${NAME} bookings with a child or infant aren't done by the bot yet. Please book this one by hand.`);
  }
  if (request.returnDate || (request.legs && request.legs.length > 1)) {
    throw new Error(`${NAME} return and multi-city bookings aren't done by the bot yet. Please book this one by hand.`);
  }
  if (request.cabinClass === "PREMIUM") throw new Error(`${NAME} has no premium economy. Please choose economy or business.`);
  const cabin = request.cabinClass === "BUSINESS" ? "BUSINESS" : request.cabinClass === "FIRST" ? "FIRST" : "ECONOMY";
  const adults = [request.passenger, ...others];

  const stage = async (s: BookingStageName) => {
    try {
      onStage?.(s);
    } catch {
      /* a progress callback never stops the booking */
    }
    if (await isCancelled?.()) throw new BookingCancelledError(`${NAME} hold cancelled before "${s}"`);
  };

  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const dialogs: string[] = [];
    context.on("page", (p) => p.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); }));

    await stage("SEARCHING");
    const page = await craneSignIn(context, "AIRPEACE", credentials).catch((err) => { throw plainMessage(err); });
    page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    const flights = await searchAirPeace(page, {
      from: request.origin,
      to: request.destination,
      dateISO: request.departureDate,
      adults: adults.length,
      cabin,
    }).catch((err) => { throw plainMessage(err); });
    if (!flights.length) throw new Error(`No ${NAME} ${request.origin}-${request.destination} flight on ${request.departureDate} with ${adults.length} seat(s).`);
    const flight = pickFlight(flights, request.preferredDepartureTime);
    if (!flight) {
      throw new Error(
        `No ${NAME} ${request.origin}-${request.destination} flight at ${request.preferredDepartureTime} on ${request.departureDate}. Flights shown: ${flights.map((f) => `${f.flightNo} ${hhmm(f.departs)}`).join(", ")}`
      );
    }

    // --- The flight's classes; the cheapest with a seat for everyone ---
    const block = page.locator(".flight").filter({ hasText: `${flight.flightNo} |` }).first();
    await block.locator("[id^=flightDetail_][id$=_collapsed]").first().click();
    const rowsLocator = block.locator(".flight-detail-row");
    await rowsLocator.first().waitFor({ state: "visible", timeout: 20_000 });
    const rowTexts = await rowsLocator.allInnerTexts();
    const rows = rowTexts.map(parseClassRow).filter((r): r is ClassRow => r != null);
    console.log(`[${LOG}] ${flight.flightNo} ${hhmm(flight.departs)} ${cabin.toLowerCase()}: ${rows.map((r) => `${r.cls}${r.seats}=${r.price}`).join(" ")}`);
    const chosen = cheapestOpenClass(rows, adults.length);
    if (!chosen) {
      throw new Error(`${NAME} ${flight.flightNo} ${hhmm(flight.departs)} has no ${cabin.toLowerCase()} class with ${adults.length} seat(s) left.`);
    }
    await stage("FLIGHT_FOUND");
    const row = rowsLocator.filter({ hasText: chosen.basis }).first();
    await row.locator("text=/NGN/").last().click();
    const pick = block.locator(`input[type=submit][value='${chosen.priceText}']`).first();
    await pick.waitFor({ state: "visible", timeout: 15_000 });
    await pick.click();
    await page.locator("#btnContinue").waitFor({ state: "visible", timeout: 15_000 });
    await Promise.all([page.waitForURL(/RezvPaxEntry/, { timeout: 45_000 }), page.locator("#btnContinue").click()]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});

    // --- Passengers ---
    await stage("FILLING_PASSENGER_DETAILS");
    const summary = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    if (!new RegExp(`Res Class\\s*:\\s*${chosen.cls}\\b`).test(summary)) {
      throw new Error(`${NAME} didn't keep the chosen class ${chosen.cls} on the passenger page, so I stopped before saving.`);
    }
    const lead = request.passenger;
    await page.fill("#contact_name0", lead.firstName);
    await page.fill("#contact_surname0", lead.lastName);
    await page.fill("#phone0", localPhone(lead.mobileNumber));
    await page.fill("#email0", lead.email);
    for (let i = 0; i < adults.length; i++) {
      const p = adults[i]!;
      const n = i + 1;
      if ((await page.locator(`#name${n}`).count()) === 0) throw new Error(`${NAME}'s passenger page has no box for passenger ${n}, so I stopped before saving.`);
      const t = craneTitle(p.title);
      await choose(page, `#gender_${n}`, t.gender);
      await page.waitForTimeout(600); // the title list fills in after the gender
      await choose(page, `#spc_${n}`, t.title);
      await page.fill(`#name${n}`, p.firstName);
      await page.fill(`#surname${n}`, p.lastName);
      const dob = "dateOfBirth" in p ? (p as { dateOfBirth?: string }).dateOfBirth : undefined;
      if (dob && /^\d{4}-\d{2}-\d{2}$/.test(dob)) await setDate(page, `#ADLTbirthDay_${n}`, dmy(dob));
    }

    // --- Save: this creates the hold ---
    await stage("REVIEWING_ITINERARY");
    await stage("CREATING_HOLD");
    await page.locator("#btnSave").click();
    const saved = await page.waitForURL(/TicketPreview/, { timeout: 60_000 }).then(() => true, () => false);
    if (!saved) {
      const why = await pageErrors(page);
      throw new Error(`${NAME} didn't save the booking${why || dialogs.length ? `: ${[...dialogs, why].filter(Boolean).join(" ")}` : "."}`);
    }
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    await page.getByText(/Ticket Time Limit/).first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
    const text = await page.locator("body").innerText();
    const hold = readHoldPage(text);
    if (!hold.pnr) throw new Error(`${NAME} moved on to payment but I couldn't read the PNR. Please check the portal before booking again.`);
    console.log(`[${LOG}] saved, PNR ${hold.pnr}, total ${hold.total}, time limit ${hold.timeLimit}`);

    const screenshot = await holdPicture(page).catch((err) => {
      console.warn(`[${LOG}] picture failed:`, err);
      return null;
    });
    return {
      pnr: hold.pnr,
      holdExpiresAt: hold.timeLimit,
      totalPayable: hold.total,
      currency: hold.total != null ? "NGN" : null,
      raw: text.replace(/[ \t]+/g, " ").slice(0, 4000),
      screenshot,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

/** A bootstrap-select box. The page's own change script can throw (nationality); the value is set anyway. */
async function choose(page: Page, selector: string, value: string): Promise<void> {
  const got = await page.evaluate(
    ([s, v]) => {
      const $ = (window as unknown as { jQuery: any }).jQuery;
      try {
        $(s).selectpicker("val", v).trigger("change");
      } catch {
        /* the page's own onchange */
      }
      return String($(s).val() ?? "");
    },
    [selector, value] as const
  );
  if (got !== value) throw new Error(`${NAME}'s passenger page didn't take "${value}" for ${selector}, so I stopped before saving.`);
}

async function setDate(page: Page, selector: string, value: string): Promise<void> {
  await page.evaluate(
    ([s, v]) => {
      const $ = (window as unknown as { jQuery: any }).jQuery;
      const el = $(s);
      const picker = el.data("daterangepicker");
      if (picker) {
        picker.setStartDate(v);
        picker.setEndDate(v);
      }
      el.val(v).trigger("change");
    },
    [selector, value] as const
  );
}

/** Any error the passenger page shows after CONTINUE. */
async function pageErrors(page: Page): Promise<string> {
  return page
    .evaluate(() =>
      Array.from(document.querySelectorAll(".ui-messages, .ui-message, .alert, .invalid-feedback, .error, [class*=error], .toast, .modal.show"))
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter((t) => t && t.length < 300)
        .slice(0, 3)
        .join(" ")
    )
    .catch(() => "");
}

/**
 * The page from the top (logo, agent, steps) down to just under "Ticket Time
 * Limit", full width: every passenger and price, without the discounts or
 * payment below. As TDIS cropped it (2026-12-21).
 */
async function holdPicture(page: Page): Promise<Buffer> {
  const bottom = await box(page.getByText(/Ticket Time Limit/).first());
  await page.evaluate(() => window.scrollTo(0, 0));
  if (!bottom) return page.screenshot({ fullPage: true });
  const width = page.viewportSize()?.width ?? 1400;
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: bottom.y + bottom.height + 14 } });
}

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  if ((await l.count()) === 0) return null;
  await l.scrollIntoViewIfNeeded().catch(() => {});
  const b = await l.boundingBox();
  if (!b) return null;
  const scrollY = await l.page().evaluate(() => window.scrollY);
  return { ...b, y: b.y + scrollY };
}
