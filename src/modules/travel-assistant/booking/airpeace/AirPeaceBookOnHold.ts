import { whileBusy } from "./busyLogins";
import { loginKey, releaseLogin } from "../heldChange";
import { adultBirthDate } from "../adultBirthDate";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { BookingCancelledError } from "../BookingCancelledError";
import type {
  BookOnHoldCredentials,
  BookOnHoldRequest,
  BookOnHoldResult,
  BookingStageName,
  OnBookingStage,
} from "../vars-platform/VarsBookOnHold";
import { craneSignIn } from "../crane/craneSignIn";
import { CRANE_PORTALS, craneBrowserChannel, portalUrl, type CraneAirline } from "../crane/cranePortals";
import { StaffSignInNeeded, readPortalPage, waitForSearchForm } from "./savedSession";
import { storedSignIn } from "./sessionStore";
import { inTurn } from "../../search/airpeace/AirPeaceAgentSearch";
import { searchAirPeace, type AirPeaceFlight, type AirPeaceQuery } from "./AirPeaceSearch";
import { SeatsShortError, combinePlans, seatPlan } from "../SeatsShortError";
import { isAbroad } from "../../core/nigerianAirports";
import { businessLetters, cabinFares, parseClassRow, type ClassRow } from "../crane/craneFares";

export { parseClassRow, type ClassRow };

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
 * Adults, children (2-11) and infants (under 2, each on an adult's lap), one
 * way or return (one PNR; both ways are on one results page). Multi-city, or a
 * different cabin each way, stops before anything is saved.
 *
 * Aero, Ibom and Arik are on the same Crane portal (TDIS, 2026-12-21): the
 * same pages, with a few words written differently (see parseClassRow).
 */

const logTag = (airline: CraneAirline) => `${CRANE_PORTALS[airline].configModule}-book`;

/** Business letters, by airline (kept for older callers; business is now told by the baggage, see craneFares). */
export const businessClasses = businessLetters;

/** The cheapest class in the cabin with a seat for everyone, or null. */
export function cheapestOpenClass(
  rows: ClassRow[],
  seatsNeeded: number,
  cabin: "ECONOMY" | "BUSINESS" | "FIRST" = "ECONOMY",
  businessLetters: ReadonlySet<string> = businessClasses("AIRPEACE")
): ClassRow | null {
  const business = cabin !== "ECONOMY";
  return rows.filter((r) => businessLetters.has(r.cls) === business && r.seats >= seatsNeeded).sort((a, b) => a.price - b.price)[0] ?? null;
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

/**
 * Reads the TicketPreview page: "TDIS TEST | MR | Adult | 1M2DH6", "TOTAL
 * 122,100.00 NGN", "Ticket Time Limit 21.Dec.2026 - 22:59" (Air Peace) or
 * "Ticket time limit 23.12.2026 - 00:57" (Arik, 2026-12-22). Aero writes
 * "ABDULLATEEF BELLOOLADAYO | MR | ADLT | 198483": ADLT, and a PNR of digits.
 */
export function readHoldPage(text: string): HoldPage {
  const pnr =
    (/\|\s*(?:Adult|Child|Infant|ADLT|ADT|CHLD|CHD|INFT?)\b[^|\n]*\|\s*(?:(?:CHLD|INFT?)\s*\|\s*)?([A-Z0-9]{5,8})\b/i.exec(text)?.[1] ??
      /\b(?:PNR|Reservation (?:Code|Number|No\.?)|Booking Reference)\s*(?:No\.?|Number|Code)?\s*[:#]?\s*([A-Z0-9]{5,8})\b/i.exec(text)?.[1])
      ?.toUpperCase() ?? null;
  const totalText = /Total Amount\s*:\s*([\d,]+(?:\.\d+)?)/i.exec(text)?.[1] ?? /\bTOTAL\s+([\d,]+\.\d{2})\s*NGN/.exec(text)?.[1];
  const total = totalText ? Number(totalText.replace(/,/g, "")) : null;
  const tl = /Ticket Time Limit\s*:?\s*(\d{1,2})[./-]([A-Za-z]{3}|\d{1,2})[./-](\d{4})\s*-?\s*(\d{1,2}):(\d{2})/i.exec(text);
  let timeLimit: string | null = null;
  if (tl) {
    const month = /^\d+$/.test(tl[2]!) ? Number(tl[2]) - 1 : MONTHS.indexOf(tl[2]!.toUpperCase());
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

// Air Peace refused a one-adult booking without a date of birth once the
// nationality was set.
export { adultBirthDate };

/** "1990-05-01" -> "01/05/1990" */
const dmy = (iso: string) => iso.split("-").reverse().join("/");

function plainMessage(err: unknown): Error {
  if (err instanceof StaffSignInNeeded) return new Error(err.message);
  return err instanceof Error ? err : new Error(String(err));
}

type CraneBookOnHold = (
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage?: OnBookingStage,
  _forceFreshLogin?: boolean,
  isCancelled?: () => Promise<boolean>
) => Promise<BookOnHoldResult>;

/** On hold on one Crane airline's agent portal. */
export function bookCraneOnHold(airline: CraneAirline): CraneBookOnHold {
  return (credentials, request, onStage, _forceFreshLogin, isCancelled) => bookOnHold(airline, credentials, request, onStage, isCancelled);
}

export const bookAirPeaceOnHold = bookCraneOnHold("AIRPEACE");

async function bookOnHold(
  airline: CraneAirline,
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage?: OnBookingStage,
  isCancelled?: () => Promise<boolean>
): Promise<BookOnHoldResult> {
  const NAME = CRANE_PORTALS[airline].name;
  const plan = planPassengers(request, NAME);

  const stage = async (s: BookingStageName) => {
    try {
      onStage?.(s);
    } catch {
      /* a progress callback never stops the booking */
    }
    if (await isCancelled?.()) throw new BookingCancelledError(`${NAME} hold cancelled before "${s}"`);
  };

  // Quotes use the same portal session; the portal keeps one search per
  // session, so a booking and a quote never run at once. A quote that would
  // wait gets FlyBro's fares; a booking waits up to 3 minutes.
  return inTurn(() => whileBusy(airline, credentials?.username, () => bookInTurn(airline, credentials, request, plan, stage)), BOOKING_TURN_WAIT_MS, airline);
}

const BOOKING_TURN_WAIT_MS = 3 * 60_000;

/** "User Name : A025AA15" in the portal's header: the agent login signed in. */
export function agentUserName(text: string): string | null {
  return /User Name\s*:\s*([A-Z0-9._-]+)/i.exec(text)?.[1]?.toUpperCase() ?? null;
}

/**
 * The bot's own signed-in session (kept by the quotes), when it is this same
 * agent login and still signed in; else null. Signing in again beside it would
 * make the portal ask to end that session (seen 2026-12-21). Whose login it is:
 * kept with the session, else the header's "User Name" (Air Peace shows it;
 * Aero, Ibom and Arik show only the agent's full name).
 */
export async function botSessionFor(browser: Browser, airline: CraneAirline, username: string): Promise<Page | null> {
  const saved = await storedSignIn(airline).catch(() => null);
  if (!saved) return null;
  const want = username.trim().toUpperCase();
  if (saved.username && saved.username !== want) return null;
  await releaseLogin(loginKey(airline, username)); // a free change waiting on this session
  const context = await browser.newContext({ storageState: saved.state, viewport: { width: 1400, height: 1000 } });
  const page = await context.newPage();
  try {
    await page.goto(portalUrl(airline, "JSF/RezvEntry.xhtml"), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await waitForSearchForm(page);
    if ((await readPortalPage(page)) !== "signed-in") throw new Error("not signed in");
    const who = saved.username ?? agentUserName(await page.locator("body").innerText());
    if (who !== want) throw new Error("another agent login");
    console.log(`[${logTag(airline)}] using the bot's signed-in session for ${who}`);
    return page;
  } catch {
    await context.close().catch(() => {});
    return null;
  }
}

/** Save was pressed and the next page never came. With no reason given the hold may still exist: booking again could make two (TDIS, 2026-12-28). */
export function unsavedMessage(name: string, reasons: string[]): string {
  const why = reasons.filter(Boolean).join(" ");
  return why ? `${name} didn't save the booking: ${why}` : `${name} gave no answer after Save, so the booking may have been saved. Please check the portal before booking again.`;
}

async function bookInTurn(
  airline: CraneAirline,
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  plan: AirPeacePlan,
  stage: (s: BookingStageName) => Promise<void>
): Promise<BookOnHoldResult> {
  const NAME = CRANE_PORTALS[airline].name;
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    const dialogs: string[] = [];
    await stage("SEARCHING");
    let page = await botSessionFor(browser, airline, credentials.username);
    if (!page) {
      const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      page = await craneSignIn(context, airline, credentials).catch((err) => { throw plainMessage(err); });
    }
    page.context().on("page", (p) => p.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); }));
    // A rebook answers the portal's questions itself (CraneRebook).
    if (!request.rebookPnr) page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    if (request.rebookPnr) {
      // Loaded here: CraneRebook uses this file's helpers too.
      const { rebookCraneHold } = await import("../crane/CraneRebook");
      return await rebookCraneHold(page, airline, request, plan, stage);
    }
    await prepareAirPeaceHold(page, request, plan, stage, airline);

    // --- Save: this creates the hold ---
    await stage("REVIEWING_ITINERARY");
    await stage("CREATING_HOLD");
    await page.locator("#btnSave").click();
    const saved = await page.waitForURL(/TicketPreview/, { timeout: 60_000 }).then(() => true, () => false);
    if (!saved) {
      throw new Error(unsavedMessage(NAME, [...dialogs, await pageErrors(page)]));
    }
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    await page.getByText(/Ticket Time Limit/i).first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
    await settled(page); // the passengers and PNR come in after "Please Wait..." (Aero, Arik: read too early, 2026-12-22)
    const text = await page.locator("body").innerText();
    const hold = readHoldPage(text);
    if (!hold.pnr) {
      console.warn(`[${logTag(airline)}] no PNR read on ${page.url()}; the page said: ${text.replace(/\s+/g, " ").slice(0, 2500)}`);
    }
    if (!hold.pnr) throw new Error(`${NAME} moved on to payment but I couldn't read the PNR. Please check the portal before booking again.`);
    console.log(`[${logTag(airline)}] saved, PNR ${hold.pnr}, total ${hold.total}, time limit ${hold.timeLimit}`);

    const screenshot = await holdPicture(page).catch((err) => {
      console.warn(`[${logTag(airline)}] picture failed:`, err);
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

export type AirPeacePlan = ReturnType<typeof planPassengers>;

/** Checks the request and splits the passengers; throws before any browser opens. */
export function planPassengers(request: BookOnHoldRequest, NAME = "Air Peace") {
  const others = request.additionalPassengers ?? [];
  const lead = request.passenger;
  const adults = [...(lead.type === "CHILD" ? [] : [lead]), ...others.filter((p) => p.type !== "CHILD" && p.type !== "INFANT")];
  const children = [...(lead.type === "CHILD" ? [lead] : []), ...others.filter((p) => p.type === "CHILD")];
  const infants = others.filter((p) => p.type === "INFANT");
  if (infants.length > adults.length) throw new Error("Each infant needs an adult: there are more infants than adults on this booking.");
  for (const p of [...children, ...infants]) {
    if (!p.dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(p.dateOfBirth)) {
      throw new Error(`${NAME} needs the date of birth for ${p.firstName} ${p.lastName}. Please add it (day first) and send again.`);
    }
  }
  if (request.legs && request.legs.length > 1) {
    throw new Error(`${NAME} multi-city bookings aren't done by the bot yet. Please book this one by hand.`);
  }
  // Premium, Biz and Business are all business class on these four (TDIS, 2026-12-22).
  const portalCabin = (c: BookOnHoldRequest["cabinClass"]): "ECONOMY" | "BUSINESS" | "FIRST" => (c === "BUSINESS" || c === "PREMIUM" ? "BUSINESS" : c === "FIRST" ? "FIRST" : "ECONOMY");
  const cabin = portalCabin(request.cabinClass);
  if (request.returnDate && request.returnCabinClass && portalCabin(request.returnCabinClass) !== cabin) {
    throw new Error(`${NAME} searches one cabin for both ways, so a different cabin each way isn't done by the bot yet. Please book this one by hand.`);
  }
  const seats = adults.length + children.length; // infants sit on a lap
  // Future Fare (TDIS, 2026-12-22): only Y (economy) or J (business), never another class.
  const fareClass = request.fareClass ? request.fareClass.toUpperCase() : null;
  return { adults, children, infants, cabin, seats, fareClass };

}

/**
 * Search, the cheapest class each way, CONTINUE, and every passenger filled in.
 * Saves nothing: the caller's CONTINUE on the passenger page creates the hold.
 */
export async function prepareAirPeaceHold(
  page: Page,
  request: BookOnHoldRequest,
  plan: AirPeacePlan,
  stage: (s: BookingStageName) => Promise<void>,
  airline: CraneAirline = "AIRPEACE"
): Promise<void> {
  const NAME = CRANE_PORTALS[airline].name;
  const LOG = logTag(airline);
  const { adults, children, infants, cabin, seats, fareClass } = plan;
  const query: AirPeaceQuery = {
    from: request.origin,
    to: request.destination,
    dateISO: request.departureDate,
    ...(request.returnDate ? { returnISO: request.returnDate } : {}),
    adults: adults.length,
    children: children.length,
    infants: infants.length,
    cabin,
  };
  const found = await searchAirPeace(page, query, airline).catch((err) => { throw plainMessage(err); });

  // One leg, or out and back: each in its own results list on the page.
  const legs = [
    { grid: "route_flightGrid0", from: request.origin, to: request.destination, date: request.departureDate, time: request.preferredDepartureTime },
    ...(request.returnDate
      ? [{ grid: "route_flightGrid1", from: request.destination, to: request.origin, date: request.returnDate, time: request.preferredReturnTime }]
      : []),
  ];
  const picks: { flight: AirPeaceFlight; chosen: ClassRow }[] = [];
  const plans: ReturnType<typeof seatPlan>[] = [];
  for (const leg of legs) {
    const flights = found.filter((f) => f.from === leg.from && f.to === leg.to && f.departs.startsWith(leg.date));
    if (!flights.length) throw new Error(`No ${NAME} ${leg.from}-${leg.to} flight on ${leg.date} with ${seats} seat(s).`);
    const flight = pickFlight(flights, leg.time);
    if (!flight) {
      throw new Error(`No ${NAME} ${leg.from}-${leg.to} flight at ${leg.time} on ${leg.date}. Flights shown: ${flights.map((f) => `${f.flightNo} ${hhmm(f.departs)}`).join(", ")}`);
    }

    // --- The flight's classes; the cheapest with a seat for everyone ---
    await settled(page, 20_000); // the portal's "Please Wait..." layer can cover the results (a click timed out under it, 2026-12-22)
    const block = page.locator(`.flight.${leg.grid}`).filter({ hasText: `${flight.flightNo} |` }).first();
    await block.locator("[id^=flightDetail_][id$=_collapsed]").first().click();
    const rowsLocator = block.locator(".flight-detail-row");
    await rowsLocator.first().waitFor({ state: "visible", timeout: 20_000 });
    const rows = (await rowsLocator.allInnerTexts()).map(parseClassRow).filter((r): r is ClassRow => r != null);
    console.log(`[${LOG}] ${flight.flightNo} ${hhmm(flight.departs)} ${cabin.toLowerCase()}: ${rows.map((r) => `${r.cls}${r.seats}=${r.price}`).join(" ")}`);
    // Economy: the cheapest fare first, as many passengers as it seats; the
    // rest are booked next on the next fare (the desk splits the booking).
    // Business: 25 kg first, then the cheapest 30 kg (TDIS, 2026-12-22).
    const fares = cabinFares(rows, cabin, airline, fareClass, isAbroad(leg.from, leg.to));
    const fit = seatPlan(fares, seats, query.childAlone === false ? adults.length : undefined);
    plans.push(fit);
    console.log(`[${LOG}] ${flight.flightNo} order: ${fares.map((r) => `${r.cls}${r.seats}/${r.baggageKg ?? "?"}kg=${r.price}`).join(" ")} -> ${fit.kind}${fit.kind === "ok" ? " " + fares[fit.index]!.cls : " " + fit.count}`);
    if (fit.kind !== "ok") continue; // nothing picked; said below, before anything is saved
    const chosen = fares[fit.index]!;
    const row = rowsLocator.filter({ hasText: chosen.basis }).first();
    await row.locator("text=/NGN/").last().click();
    // Several rows can share a price (Aero: K at 153,888 three times): the button in the chosen row when it has one.
    const inRow = row.locator(`input[type=submit][value='${chosen.priceText}']`);
    const pick = (await inRow.count()) ? inRow.first() : block.locator(`input[type=submit][value='${chosen.priceText}']`).first();
    await pick.waitFor({ state: "visible", timeout: 15_000 });
    await pick.click();
    await page.waitForTimeout(1_500);
    picks.push({ flight, chosen });
  }
  const shortCabin = cabin === "ECONOMY" ? "ECONOMY" : "BUSINESS";
  if (fareClass && plans.some((p) => p.kind !== "ok")) {
    const p = plans.find((x) => x.kind !== "ok")!;
    // Future Fare takes only its own class: never split onto another one.
    throw new SeatsShortError("cabin", p.kind === "split" || p.kind === "cabin" ? Math.min(p.count, seats) : 0, shortCabin);
  }
  combinePlans(plans, shortCabin);
  await stage("FLIGHT_FOUND");
  await page.locator("#btnContinue").waitFor({ state: "visible", timeout: 15_000 });
  await Promise.all([page.waitForURL(/RezvPaxEntry/, { timeout: 45_000 }), page.locator("#btnContinue").click({ noWaitAfter: true })]);
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});

  // --- Passengers: adults, then children, then infants, numbered 1, 2, 3... ---
  await stage("FILLING_PASSENGER_DETAILS");
  const summary = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  for (const { flight, chosen } of picks) {
    const no = flight.flightNo.replace("-", " ");
    if (!new RegExp(`${no}\\s*\\|\\s*Res Class\\s*:\\s*${chosen.cls}\\b`).test(summary)) {
      throw new Error(`${NAME} didn't keep class ${chosen.cls} on ${flight.flightNo} on the passenger page, so I stopped before saving.`);
    }
  }
  const lead = request.passenger;
  await page.fill("#contact_name0", lead.firstName);
  await page.fill("#contact_surname0", lead.lastName);
  await page.fill("#phone0", localPhone(lead.mobileNumber));
  await page.fill("#email0", lead.email);
  const needBox = async (n: number) => {
    if ((await page.locator(`#name${n}`).count()) === 0) throw new Error(`${NAME}'s passenger page has no box for passenger ${n}, so I stopped before saving.`);
  };
  let n = 0;
  for (const p of adults) {
    n++;
    await needBox(n);
    const t = craneTitle(p.title);
    await choose(page, NAME, `#gender_${n}`, t.gender);
    await page.waitForTimeout(600); // the title list fills in after the gender
    await chooseTitle(page, NAME, n, t.title, false);
    await page.fill(`#name${n}`, p.firstName);
    await page.fill(`#surname${n}`, p.lastName);
    const given = "dateOfBirth" in p ? (p as { dateOfBirth?: string }).dateOfBirth : undefined;
    const dob = given && /^\d{4}-\d{2}-\d{2}$/.test(given) ? given : adultBirthDate();
    if ((await page.locator(`#ADLTbirthDay_${n}`).count()) > 0) {
      await setDate(page, `#ADLTbirthDay_${n}`, dmy(dob));
      const got = await page.locator(`#ADLTbirthDay_${n}`).inputValue().catch(() => "");
      if (got !== dmy(dob)) throw new Error(`${NAME}'s passenger page didn't take the date of birth for passenger ${n}, so I stopped before saving.`);
    }
    await nationality(page, NAME, n);
  }
  for (const p of children) {
    n++;
    await needBox(n);
    await chooseTitle(page, NAME, n, craneTitle(p.title).title, true);
    await page.fill(`#name${n}`, p.firstName);
    await page.fill(`#surname${n}`, p.lastName);
    await setDate(page, `#CHLDbirthDay_${n}`, dmy(p.dateOfBirth!));
    await nationality(page, NAME, n);
  }
  for (let i = 0; i < infants.length; i++) {
    const p = infants[i]!;
    n++;
    await needBox(n);
    await choose(page, NAME, `#infant-a_${n}`, String(i + 1)); // each infant with its own adult
    await chooseTitle(page, NAME, n, craneTitle(p.title).title, true);
    await page.fill(`#name${n}`, p.firstName);
    await page.fill(`#surname${n}`, p.lastName);
    await setDate(page, `#INFTbirthDay_${n}`, dmy(p.dateOfBirth!));
    await nationality(page, NAME, n);
  }
}

/**
 * The title box, as each portal has it (seen 2026-12-21): Air Peace lists
 * MR/MRS/MISS/MSTR...; Ibom lists only MASTER for a child and INF for an
 * infant; Aero and Arik have no title box (the gender box says Mr. or
 * Mrs./Miss). A child or infant takes the portal's only title when the asked
 * one isn't offered; an adult's must be there.
 */
async function chooseTitle(page: Page, NAME: string, n: number, want: string, young: boolean): Promise<void> {
  const sel = `#spc_${n}`;
  const offered = await page.evaluate((s) => {
    const el = document.querySelector(s) as HTMLSelectElement | null;
    return el ? Array.from(el.options).map((o) => o.value).filter((v) => v && v !== "DR" && !/^PRF/.test(v)) : null;
  }, sel);
  if (offered === null) return; // no title box on this portal
  const value = offered.includes(want) ? want : young && offered.length === 1 ? offered[0]! : null;
  if (!value) throw new Error(`${NAME}'s passenger page offers ${offered.join("/") || "no title"} for passenger ${n}, not ${want}, so I stopped before saving.`);
  await choose(page, NAME, sel, value);
}

/**
 * Nationality: Nigeria. Air Peace won't save without it for every passenger
 * (a "Nationality" pop-up on CONTINUE for an infant, in TDIS's recording of
 * 2026-12-21). Passengers are Nigerian on these domestic bookings.
 */
async function nationality(page: Page, NAME: string, n: number): Promise<void> {
  if ((await page.locator(`#nationality_${n}`).count()) === 0) return;
  await choose(page, NAME, `#nationality_${n}`, "NG");
}

/** A bootstrap-select box. The page's own change script can throw (nationality); the value is set anyway. */
async function choose(page: Page, NAME: string, selector: string, value: string): Promise<void> {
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
export async function holdPicture(page: Page): Promise<Buffer> {
  await settled(page);
  const bottom = await box(page.getByText(/Ticket Time Limit/i).first());
  await page.evaluate(() => window.scrollTo(0, 0));
  if (!bottom) return page.screenshot({ fullPage: true });
  const width = page.viewportSize()?.width ?? 1400;
  return page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: bottom.y + bottom.height + 14 } });
}

/**
 * The portal greys the page and shows "Please Wait..." while it works; a
 * picture taken then came out dark (TDIS, 2026-12-22, PNR 1M2ESM). Waits until
 * the words are gone, nothing dims the page, and the network is quiet (up to
 * 30 seconds; then the picture is taken anyway).
 */
export async function settled(page: Page, timeoutMs = 30_000): Promise<boolean> {
  await page.waitForLoadState("networkidle", { timeout: timeoutMs }).catch(() => {});
  const clear = await page
    .waitForFunction(
      () => {
        if (/please\s*wait/i.test(document.body?.innerText ?? "")) return false;
        const w = window.innerWidth;
        const h = window.innerHeight;
        // Anything fixed over most of the screen with a see-through dark or white layer.
        return !Array.from(document.querySelectorAll("body *")).some((e) => {
          const cs = getComputedStyle(e);
          if ((cs.position !== "fixed" && cs.position !== "absolute") || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
          const r = e.getBoundingClientRect();
          if (r.width < w * 0.8 || r.height < h * 0.8) return false;
          const bg = cs.backgroundColor;
          const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(bg)?.[1];
          return (alpha != null && Number(alpha) > 0 && Number(alpha) < 1) || (Number(cs.opacity) > 0 && Number(cs.opacity) < 1 && bg !== "rgba(0, 0, 0, 0)");
        });
      },
      undefined,
      { timeout: timeoutMs, polling: 500 }
    )
    .then(() => true, () => false);
  await page.waitForTimeout(800); // the fade-out
  return clear;
}

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  if ((await l.count()) === 0) return null;
  await l.scrollIntoViewIfNeeded().catch(() => {});
  const b = await l.boundingBox();
  if (!b) return null;
  const scrollY = await l.page().evaluate(() => window.scrollY);
  return { ...b, y: b.y + scrollY };
}
