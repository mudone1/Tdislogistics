import { chromium } from "playwright";
import type { BookOnHoldCredentials } from "../vars-platform/VarsBookOnHold";
import { bookingSegments, issuedTicketNumbers, retrieveCommand } from "./kiuTerminal";
import { KiuTerminal, login, terminalPicture } from "./ValueJetTerminalBookOnHold";

// Opens (un-uses) an issued ValueJet ticket on the KIU terminal, the way
// TDIS staff do it (2026-12-12): *PNR, then for each flight X1, 6, ER. The
// ticket stays on the booking (TKT/ET ...) with no flight on it ("NO ITIN").
//
// Written from the staff's steps and a screenshot; not run against a real
// ticket yet. It refuses to cancel anything on a booking that shows no
// issued e-ticket, so a plain hold is never wiped by mistake.

const LOG = "valuejet-open-ticket";
const MAX_FLIGHTS = 4;

export interface OpenTicketResult {
  pnr: string;
  tickets: string[]; // e-ticket numbers on the booking
  flightsCancelled: string[]; // the flight lines that were taken off
  screenshot: Buffer | null; // the terminal from *PNR to the last ER
  raw: string;
}

export async function openValueJetTicket(credentials: BookOnHoldCredentials, pnrRaw: string): Promise<OpenTicketResult> {
  const pnr = pnrRaw.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(pnr)) throw new Error(`"${pnrRaw}" isn't a ValueJet booking reference (6 letters/numbers)`);

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
    await login(page, credentials);
    const terminal = await KiuTerminal.open(page);

    const shown = await terminal.run(retrieveCommand(pnr), 30000);
    const tickets = issuedTicketNumbers(shown);
    const flights = bookingSegments(shown);
    let raw = shown;
    if (!/RP\//.test(shown) || !shown.includes(pnr)) throw new Error(`Couldn't open booking ${pnr}: ${tidy(shown)}`);
    if (tickets.length === 0) throw new Error(`${pnr} has no issued e-ticket (no TKT/ET line) — nothing was changed`);
    if (flights.length === 0) throw new Error(`${pnr} has no flight on it (NO ITIN) — the ticket is already open`);
    if (flights.length > MAX_FLIGHTS) throw new Error(`${pnr} has ${flights.length} flights — open it by hand`);
    console.log(`[${LOG}] ${pnr}: ticket(s) ${tickets.join(", ")}; flights: ${flights.join(" | ")}`);

    const cancelled: string[] = [];
    for (let i = 0; i < flights.length; i++) {
      const x = await terminal.run("X1");
      if (!/\bOK\b/.test(x)) throw new Error(`X1 refused on ${pnr}: ${tidy(x)}${cancelled.length ? ` (already opened: ${cancelled.join(" | ")})` : ""}`);
      const six = await terminal.run("6");
      if (!/\bOK\b/.test(six)) throw new Error(`"6" refused on ${pnr}: ${tidy(six)}`);
      const saved = await terminal.run("ER", 30000);
      raw += `\n${x}\n${six}\n${saved}`;
      if (!saved.includes(pnr)) throw new Error(`ER didn't save ${pnr}: ${tidy(saved)}`);
      cancelled.push(flights[i]);
      const left = bookingSegments(saved);
      if (left.length !== flights.length - cancelled.length) {
        throw new Error(`${pnr}: expected ${flights.length - cancelled.length} flight(s) left after ER, the terminal shows ${left.length}: ${tidy(saved)}`);
      }
      if (issuedTicketNumbers(saved).length === 0) throw new Error(`${pnr}: the e-ticket line is missing after ER — check it by hand: ${tidy(saved)}`);
    }
    console.log(`[${LOG}] ${pnr}: opened (${cancelled.length} flight(s) taken off)`);

    const screenshot = await terminalPicture(page, retrieveCommand(pnr)).catch((err) => {
      console.warn(`[${LOG}] terminal picture failed:`, err);
      return page.screenshot({ fullPage: true }).catch(() => null);
    });
    return { pnr, tickets, flightsCancelled: cancelled, screenshot, raw };
  } finally {
    await browser.close().catch(() => {});
  }
}

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}
