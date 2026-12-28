import { chromium, type BrowserContext, type Page } from "playwright";
import { airlineCodes } from "../../core/airportCodes";
import { BookingCancelledError } from "../BookingCancelledError";
import type {
  BookOnHoldCredentials,
  BookOnHoldRequest,
  BookOnHoldResult,
  BookingStageName,
  OnBookingStage,
} from "../vars-platform/VarsBookOnHold";
import {
  availabilityCommand,
  cabinFares,
  cheapestClass,
  type KiuCabin,
  emailCommand,
  nameCommand,
  parseAvailability,
  phoneCommand,
  pickOption,
  readBookingTotal,
  childNameCommand,
  infantNameCommand,
  infantSsrCommand,
  purgeCommand,
  readPnr,
  receivedFromCommand,
  sellCommand,
  sellConfirmed,
  readTimeLimit,
  timeLimitCommand,
  leavesWithinAnHour,
  bookingSegments,
  issuedTicketNumbers,
  retrieveCommand,
} from "./kiuTerminal";
import { SeatsShortError, combinePlans, seatPlan } from "../SeatsShortError";
import { RebookStopError } from "../rebookErrors";

// ValueJet on hold through the KIU terminal (kiu.click/bypass/), the way
// staff do it by hand — see kiuTerminal.ts for the commands. Children and
// infants too since 2026-12-19 (TDIS gave the codes); the older Reservations
// screens (ValueJetBookOnHold.ts) are no longer used.

const LOG = "valuejet-terminal";
const LOGIN_URL = "https://kiu.click/login/";
const TERMINAL_URL = "https://kiu.click/bypass/";

export async function bookValueJetViaTerminal(
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage?: OnBookingStage,
  forceFreshLogin?: boolean,
  isCancelled?: () => Promise<boolean>
): Promise<BookOnHoldResult> {
  try {
    return await bookOnce(credentials, request, onStage, isCancelled, false);
  } catch (err) {
    // Close to departure ValueJet refuses the usual time limit ("NOT ALLOWED
    // TIME LIMIT EXCEEDED"): book again with plain 8X, about 10 minutes
    // (TDIS, 2026-12-21). Nothing was saved, so the seats went back.
    if (!(err instanceof Error) || !TIME_LIMIT_REFUSED.test(err.message)) throw err;
    console.log(`[${LOG}] time limit refused, booking again with 8X`);
    return bookOnce(credentials, request, onStage, isCancelled, true);
  }
}

const TIME_LIMIT_REFUSED = /TIME\s+LIMIT\s+EXCEEDED/i;

async function bookOnce(
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage: OnBookingStage | undefined,
  isCancelled: (() => Promise<boolean>) | undefined,
  forceShortHold: boolean
): Promise<BookOnHoldResult> {
  const others = request.additionalPassengers ?? [];
  const lead = request.passenger;
  const adults = [...(lead.type === "CHILD" ? [] : [lead]), ...others.filter((p) => p.type !== "CHILD" && p.type !== "INFANT")];
  const children = [...(lead.type === "CHILD" ? [lead] : []), ...others.filter((p) => p.type === "CHILD")];
  const infants = others.filter((p) => p.type === "INFANT");
  if (infants.length > adults.length) throw new Error("Each infant needs an adult: there are more infants than adults on this booking.");

  const stage = async (s: BookingStageName) => {
    try {
      onStage?.(s);
    } catch {
      /* a progress callback never stops the booking */
    }
    if (await isCancelled?.()) throw new BookingCancelledError(`ValueJet hold cancelled before "${s}"`);
  };

  const seats = adults.length + children.length; // infants sit on an adult's lap
  const kiuCabin = (c: typeof request.cabinClass): KiuCabin =>
    c === "PREMIUM" || c === "BUSINESS" ? c : c === "FIRST" ? "BUSINESS" : "ECONOMY";
  const cabin: KiuCabin = kiuCabin(request.cabinClass);
  // The return's own cabin when it differs (TDIS, 2026-12-17).
  const returnCabin: KiuCabin = request.returnCabinClass ? kiuCabin(request.returnCabinClass) : cabin;

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  let terminal: KiuTerminal | null = null;
  let saved = false;
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    const page = await context.newPage();
    await login(page, credentials);
    terminal = await KiuTerminal.open(page);

    // "rebook" (TDIS, 2026-12-26): the expired booking first (*PNR), then the
    // same search and sale; its names and contacts are on it already, so only
    // the time limit, RF and ER follow.
    const rebook = request.rebookPnr?.trim().toUpperCase() ?? null;
    if (rebook) {
      const shown = await terminal.run(retrieveCommand(rebook), 30000);
      if (!/RP\//.test(shown) || !shown.includes(rebook)) throw new Error(`Couldn't open booking ${rebook}: ${tidy(shown)}`);
      if (issuedTicketNumbers(shown).length) throw new RebookStopError("issued", `${rebook} shows an issued ticket on ValueJet`);
      if (bookingSegments(shown).some((s) => /\b(?:HK|KK|SS|TK)\d/.test(s))) throw new RebookStopError("on_hold", `${rebook} still has a flight on it on ValueJet`, readTimeLimit(shown));
      console.log(`[${LOG}] ${rebook}: expired booking open, putting the flight back`);
    }

    // --- Flights ---
    await stage("SEARCHING");
    const legs = [
      { date: request.departureDate, from: request.origin, to: request.destination, time: request.preferredDepartureTime, cabin },
      ...(request.returnDate
        ? [{ date: request.returnDate, from: request.destination, to: request.origin, time: request.preferredReturnTime, cabin: returnCabin }]
        : []),
    ];
    const findFlight = async (leg: (typeof legs)[number]) => {
      let options: ReturnType<typeof parseAvailability> = [];
      let option: ReturnType<typeof pickOption> = null;
      // An airport with two codes (Anambra: ANA, CHE): the next is asked only when the first has no flight.
      for (const [from, to] of airlineCodes(leg.from).flatMap((f) => airlineCodes(leg.to).map((t) => [f, t] as const))) {
        const shown = parseAvailability(await terminal!.run(availabilityCommand(leg.date, from, to)));
        option = pickOption(shown, from, to, leg.time);
        if (shown.length) options = shown;
        if (option) break;
      }
      if (!option) {
        const times = options.filter((o) => o.segments === 1).map((o) => `${o.flight} ${o.departure}`).join(", ");
        throw new Error(
          `No direct ValueJet ${leg.from}-${leg.to} flight on ${leg.date}${leg.time ? ` at ${leg.time}` : ""}. Flights shown: ${times || "none"}`
        );
      }
      return option;
    };
    // Seats first, on every leg, before anything is sold: the cheapest class
    // in the cabin must take everyone, or the desk splits / asks to readjust.
    const plans = [];
    let firstDeparture: string | null = null; // the outbound flight's time, for the time limit
    for (const leg of legs) {
      const option = await findFlight(leg);
      firstDeparture ??= option.departure;
      const fares = cabinFares(option.classes, leg.cabin);
      console.log(`[${LOG}] ${option.flight} ${option.departure} ${leg.cabin.toLowerCase()} seats: ${fares.map((f) => `${f.code}${f.seats}`).join(" ")}`);
      if (rebook) {
        // One booking, so one class for everyone: the cheapest with enough seats.
        if (!cheapestClass(option.classes, seats, leg.cabin)) throw new SeatsShortError("cabin", Math.max(0, ...fares.map((f) => f.seats)), leg.cabin);
        continue;
      }
      const plan = seatPlan(fares, seats);
      if (plan.kind === "cabin") combinePlans([plan], leg.cabin);
      plans.push(plan);
    }
    combinePlans(plans, cabin);

    for (const leg of legs) {
      // Sell from a fresh display: a sell line number refers to the last one shown.
      const option = await findFlight(leg);
      const classCode = cheapestClass(option.classes, seats, leg.cabin);
      if (!classCode) throw new Error(`${option.flight} ${option.departure} has no open class with ${seats} seat(s): ${option.classes}`);
      const sold = await terminal.run(sellCommand(seats, classCode, option.line));
      if (!sellConfirmed(sold, seats)) throw new Error(`Couldn't take ${seats} seat(s) in class ${classCode} on ${option.flight}: ${tidy(sold)}`);
      console.log(`[${LOG}] sold ${option.flight} ${option.departure} class ${classCode} x${seats}`);
    }
    await stage("FLIGHT_FOUND");

    // --- Names and contacts ---
    await stage("FILLING_PASSENGER_DETAILS");
    // ValueJet has no title field: a Dr goes in front of the first name (TDIS rule).
    for (const p of rebook ? [] : adults) {
      const first = /^dr\.?$/i.test(p.title ?? "") && !/^dr\b/i.test(p.firstName) ? `DR ${p.firstName}` : p.firstName;
      await terminal.expectOk(nameCommand(p.lastName, first));
    }
    // Infants before children: with only adults on the booking so far, P1,
    // P2... can only be an adult.
    for (const [i, p] of rebook ? [] : infants.entries()) await terminal.expectOk(infantNameCommand(p.lastName, p.firstName, p.title, i + 1));
    for (const p of rebook ? [] : children) await terminal.expectOk(childNameCommand(p.lastName, p.firstName, p.title));
    if (!rebook) await terminal.run(phoneCommand(request.passenger.mobileNumber));
    if (!rebook && request.passenger.email?.trim()) await terminal.run(emailCommand(request.passenger.email));
    // Leaving within the hour: plain 8X (about 10 minutes) instead of a time limit.
    const shortHold = forceShortHold || leavesWithinAnHour(request.departureDate, firstDeparture);
    const limit = await terminal.run(shortHold ? "8X" : timeLimitCommand(request.departureDate));
    if (!rebook) await terminal.run(purgeCommand());
    await terminal.expectOk(receivedFromCommand(request.receivedFrom ?? "TDIS"));

    // --- Save ---
    await stage("CREATING_HOLD");
    const record = await terminal.run("ER", 30000);
    const pnr = readPnr(record);
    // "CHECK ITIN/PAX": the seat taken is gone by the time it's saved (TDIS,
    // 2026-12-17). Remove it (X1); the booking desk then offers what is
    // still available.
    if (!pnr && /CHECK\s+ITIN/i.test(record)) {
      await terminal.run("X1", 10000).catch(() => {});
      throw new Error(`SEAT_GONE: the seat on the ${firstDeparture ?? ""} flight is no longer available (${tidy(record)})`);
    }
    if (!pnr) throw new Error(`The booking didn't save: ${tidy(record)}`);
    if (rebook && pnr !== rebook) throw new Error(`ER showed ${pnr} instead of ${rebook}. Please check both on ValueJet.`);
    saved = true;
    console.log(`[${LOG}] saved, PNR ${pnr}`);

    // Infants (TDIS, 2026-12-22): on the saved booking, each infant's date of
    // birth on its adult ("4INFT/LAST/FIRST26APR26/P1"), then 6, then ER.
    const dated = infants.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dateOfBirth ?? ""));
    if (dated.length) {
      for (const p of dated) await terminal.run(infantSsrCommand(p.lastName, p.firstName, p.dateOfBirth!, infants.indexOf(p) + 1));
      await terminal.run("6");
      const again = await terminal.run("ER", 30000);
      if (!readPnr(again)) console.warn(`[${LOG}] ${pnr}: ER after the infant's date of birth didn't show the booking: ${tidy(again)}`);
    }
    if (dated.length < infants.length) console.warn(`[${LOG}] ${pnr}: ${infants.length - dated.length} infant(s) without a date of birth, no 4INFT`);

    await stage("REVIEWING_ITINERARY");
    let screenshot: Buffer | null = null;
    let priced: string;
    if (legs.every((l) => l.cabin === "ECONOMY")) {
      // --- Itinerary picture: IE, then the red ITINERARY link ---
      await terminal.run("IE");
      screenshot = await itineraryPicture(page, context).catch((err) => {
        console.warn(`[${LOG}] itinerary picture failed, using the terminal instead:`, err);
        return page.screenshot().catch(() => null);
      });
      priced = await terminal.run("WS");
    } else {
      // Premium/business (TDIS team): no itinerary; the picture is the
      // terminal itself, from the ER display down to the WS fare. Taken in two
      // parts, since the terminal drops the ER display from view once WS has
      // printed (2026-12-13: the picture showed only the price), then joined.
      const shot = (command: string) =>
        terminalPicture(page, command).catch((err) => {
          console.warn(`[${LOG}] terminal picture after ${command} failed, using the visible terminal:`, err);
          return page.screenshot().catch(() => null);
        });
      const afterEr = await shot("ER");
      priced = await terminal.run("WS");
      const afterWs = await shot("WS");
      screenshot = await stackPictures(context, [afterEr, afterWs]).catch((err) => {
        console.warn(`[${LOG}] joining the pictures failed, sending the price part:`, err);
        return afterWs ?? afterEr;
      });
    }

    // --- Price: WS, for everyone on the booking ---
    const total = readBookingTotal(priced);
    if (total == null) console.warn(`[${LOG}] no price read from WS: ${tidy(priced)}`);

    return {
      pnr,
      holdExpiresAt: shortHold ? new Date(Date.now() + 10 * 60_000).toISOString() : readTimeLimit(record) ?? readTimeLimit(limit),
      totalPayable: total,
      currency: total != null ? "NGN" : null,
      raw: `${record}\n${priced}`,
      screenshot,
    };
  } catch (err) {
    // Nothing saved yet: drop the half-built booking so the seats go back.
    if (terminal && !saved) await terminal.run("I", 8000).catch(() => {});
    throw err;
  } finally {
    await browser.close().catch(() => {});
  }
}

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}

export async function login(page: Page, credentials: BookOnHoldCredentials): Promise<void> {
  console.log(`[${LOG}] logging in`);
  await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded" });
  // The site's cookie notice (its only button is "Accept"; the cookies are
  // the ones it needs for login security) covers the form until accepted.
  await acceptCookieNotice(page, 8000);
  await page.locator('input[name="username"]').fill(credentials.username);
  await page.locator('input[name="password"]').fill(credentials.password);
  // Not the "Log in with Office" checkbox: the real submit button.
  const button = page.locator('button[type="submit"]').filter({ hasText: /^Log in$/ }).first();
  await button.click({ timeout: 10000 }).catch(async (err) => {
    await acceptCookieNotice(page, 3000);
    await page.waitForTimeout(1000);
    await button.click({ timeout: 8000, force: true }).catch(() => {
      throw err;
    });
  });
  await page.waitForURL((url) => !/\/login\/?$/.test(url.pathname), { timeout: 45000 }).catch(async () => {
    // Only the site's own error line (wrong password, locked…), not the whole page.
    const problem = await page
      .locator('[role="alert"], .p-toast-message, .p-message, [class*="error" i]')
      .allInnerTexts()
      .then((t) => tidy(t.join(" ")).slice(0, 160))
      .catch(() => "");
    throw new Error(`ValueJet login didn't go through${problem ? `: ${problem}` : " — check the saved ValueJet email and password"}`);
  });
}

async function acceptCookieNotice(page: Page, waitMs: number): Promise<void> {
  const accept = page.locator('[data-pc-section="mask"] button[aria-label="Accept"], [role="dialog"] button:has-text("Accept")').first();
  try {
    await accept.waitFor({ state: "visible", timeout: waitMs });
    await accept.click({ timeout: 5000 });
    await accept.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  } catch {
    /* no notice shown */
  }
}

/** The terminal on kiu.click/bypass/: type a command, press Enter, read what it printed. */
export class KiuTerminal {
  constructor(private readonly page: Page) {}

  static async open(page: Page): Promise<KiuTerminal> {
    await page.goto(TERMINAL_URL, { waitUntil: "domcontentloaded" });
    await acceptCookieNotice(page, 3000);
    await page.getByText(/Terminal:/).first().waitFor({ state: "visible", timeout: 60000 });
    await page.waitForTimeout(1500); // the loading cover fades out after the panel appears
    return new KiuTerminal(page);
  }

  private async screenText(): Promise<string> {
    return this.page.evaluate(() => document.body.innerText);
  }

  private async focus(): Promise<void> {
    const box = this.page.locator("input:visible, textarea:visible, [contenteditable='true']:visible").last();
    if (await box.count()) {
      await box.click({ timeout: 5000 }).catch(() => {});
      return;
    }
    // No input box found: click the bottom of the terminal panel, where the prompt is.
    const panel = this.page.getByText(/Terminal:/).first();
    const area = await panel.boundingBox();
    if (area) await this.page.mouse.click(area.x + 200, Math.min(area.y + 600, (this.page.viewportSize()?.height ?? 900) - 80));
  }

  /** Runs one command and returns everything printed after it. */
  async run(command: string, timeoutMs = 20000): Promise<string> {
    const before = await this.screenText();
    await this.focus();
    await this.page.keyboard.type(command, { delay: 15 });
    await this.page.keyboard.press("Enter");

    // Wait until the screen grows past the echoed command and then stops changing.
    const started = Date.now();
    let last = "";
    let stableSince = Date.now();
    while (Date.now() - started < timeoutMs) {
      await this.page.waitForTimeout(400);
      const now = await this.screenText();
      if (now !== last) {
        last = now;
        stableSince = Date.now();
        continue;
      }
      if (afterCommand(now, command) && now !== before && Date.now() - stableSince >= 1200) break;
    }
    const reply = afterCommand(last, command) ?? "";
    console.log(`[${LOG}] > ${command.startsWith("AP") ? `${command.slice(0, 4)}…` : command}  →  ${tidy(reply).slice(0, 200)}`);
    return reply;
  }

  async expectOk(command: string): Promise<void> {
    const reply = await this.run(command);
    if (!/\bOK\b/.test(reply)) throw new Error(`The terminal refused "${command}": ${tidy(reply)}`);
  }
}

/** The text printed after the last time the command was echoed, if it was echoed. */
function afterCommand(screen: string, command: string): string | null {
  const lines = screen.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].replace(/^>\s*/, "").trim() === command) {
      const rest = lines.slice(i + 1);
      return rest.some((l) => l.replace(/^>\s*/, "").trim()) ? rest.join("\n") : null;
    }
  }
  return null;
}

/**
 * The terminal from the last "ER" command down to the end of what WS
 * printed. The terminal panel scrolls inside a fixed height, so it's opened
 * up to its full height first, then that stretch is cut out.
 */
export async function terminalPicture(page: Page, fromCommand = "ER"): Promise<Buffer> {
  await page.setViewportSize({ width: 1400, height: 4000 });
  const box = await page.evaluate((command) => {
    // Let every scrolling box that holds the terminal text show all of it.
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && /RECEIVED FROM|TOTALS/.test(el.innerText)) {
        el.style.maxHeight = "none";
        el.style.height = "auto";
        el.style.overflowY = "visible";
      }
    }
    const texts: Text[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? "").trim()) texts.push(n as Text);
    const rectOf = (t: Text) => {
      const r = document.createRange();
      r.selectNodeContents(t);
      return r.getBoundingClientRect();
    };
    // The echo of the command: a line that is just the command (maybe after the ">" prompt).
    let start = -1;
    for (let i = texts.length - 1; i >= 0; i--) {
      if (texts[i].textContent!.trim().replace(/^>\s*/, "") === command) {
        start = i;
        break;
      }
    }
    if (start < 0) return null;
    // The end: the last line before the next bare ">" prompt (or the KIU
    // copyright bar). Was "the last text on the page", which reached the
    // copyright line at the foot of the opened-up terminal: each part came
    // out thousands of pixels tall, mostly empty (2026-12-13, 1018x7594).
    let end = start;
    for (let i = start + 1; i < texts.length; i++) {
      const t = texts[i].textContent!.trim();
      if (/copyright|KIU System Solutions/i.test(t)) break;
      if (t === ">" && i > start + 1) break;
      end = i;
    }
    const top = rectOf(texts[start]).top;
    let bottom = top;
    let left = Infinity;
    let right = 0;
    for (let i = start; i <= end; i++) {
      const r = rectOf(texts[i]);
      if (!r.width) continue;
      bottom = Math.max(bottom, r.bottom);
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    return { top: top + window.scrollY, bottom: bottom + window.scrollY, left, right };
  }, fromCommand);
  if (!box || box.bottom - box.top < 40) throw new Error(`couldn't find "${fromCommand}" and what followed it on the terminal`);
  const pad = 16;
  return page.screenshot({
    fullPage: true,
    clip: {
      x: Math.max(0, box.left - pad),
      y: Math.max(0, box.top - 4),
      width: Math.min(1400, box.right - box.left + pad * 4),
      height: box.bottom - box.top + 10,
    },
  });
}

/** Pictures one under the other, as one image (drawn on a blank page). */
export async function stackPictures(context: BrowserContext, pictures: (Buffer | null)[]): Promise<Buffer | null> {
  const parts = pictures.filter((p): p is Buffer => !!p);
  if (parts.length <= 1) return parts[0] ?? null;
  const sheet = await context.newPage();
  try {
    await sheet.setViewportSize({ width: 1400, height: 800 });
    const imgs = parts.map((p) => `<img src="data:image/png;base64,${p.toString("base64")}">`).join("");
    await sheet.setContent(
      `<html><body style="margin:0;background:#fff"><div id="s" style="display:inline-flex;flex-direction:column;align-items:flex-start;gap:6px">${imgs}</div></body></html>`
    );
    await sheet.waitForFunction(() => Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0), undefined, { timeout: 10000 });
    return await sheet.locator("#s").screenshot();
  } finally {
    await sheet.close().catch(() => {});
  }
}

/** Clicks the red "ITINERARY * PNR" line and photographs the itinerary it opens. */
export async function itineraryPicture(page: Page, context: BrowserContext): Promise<Buffer> {
  const link = page.getByText(/ITINERARY\s*\*\s*[A-Z0-9]{6}/).last();
  const popup = context.waitForEvent("page", { timeout: 20000 }).catch(() => null);
  await link.click({ timeout: 10000 });
  const win = await popup;
  if (win) {
    await win.waitForLoadState("domcontentloaded").catch(() => {});
    await win.getByText(/Reservation Code/i).first().waitFor({ timeout: 20000 }).catch(() => {});
    await win.setViewportSize({ width: 900, height: 1100 }).catch(() => {});
    await win.waitForTimeout(800);
    const shot = await itineraryOnly(win);
    await win.close().catch(() => {});
    return shot;
  }
  // Opened inside the page instead (a pop-up panel).
  await page.getByText(/Reservation Code/i).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  const shot = await itineraryOnly(page);
  await page.getByText(/^\s*Close\s*$/i).last().click({ timeout: 5000 }).catch(() => page.keyboard.press("Escape"));
  return shot;
}

/** Just the itinerary sheet, without the print/close bar, when it can be found. */
async function itineraryOnly(target: Page): Promise<Buffer> {
  const sheet = await target
    .evaluate(() => {
      const code = Array.from(document.querySelectorAll<HTMLElement>("body *")).find(
        (el) => el.children.length === 0 && /reservation code/i.test(el.textContent ?? "")
      );
      // Walk up to the block that also holds the passenger table.
      let el: HTMLElement | null = code ?? null;
      while (el && !/passenger name[\s\S]*type name/i.test(el.innerText)) el = el.parentElement;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: el.scrollHeight };
    })
    .catch(() => null);
  if (sheet && sheet.width > 200 && sheet.height > 200) {
    const pad = 12;
    return target.screenshot({
      fullPage: true,
      clip: { x: Math.max(0, sheet.x - pad), y: Math.max(0, sheet.y - pad), width: sheet.width + pad * 2, height: sheet.height + pad * 2 },
    });
  }
  return target.screenshot({ fullPage: true });
}
