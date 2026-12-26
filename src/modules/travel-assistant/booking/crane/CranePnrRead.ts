import { chromium } from "playwright";
import { contactsOnPage, passengersOnPage, type PnrOnSite } from "../../../booking-desk/rebookByHand";
import { botSessionFor } from "../airpeace/AirPeaceBookOnHold";
import { StaffSignInNeeded } from "../airpeace/savedSession";
import { tablesOnPage } from "../pnrPage";
import type { BookOnHoldCredentials } from "../vars-platform/VarsBookOnHold";
import { readOptionDate, readRebookState } from "./CraneRebook";
import { craneBrowserChannel, CRANE_PORTALS, type CraneAirline } from "./cranePortals";
import { flightRows, openPnr } from "./CraneReschedule";
import { craneSignIn } from "./craneSignIn";

/** Opens a PNR and reads who is on it and their contacts (TDIS screenshot of Arik, 2026-12-26). Changes nothing. */
export async function readCranePnr(airline: CraneAirline, credentials: BookOnHoldCredentials, pnrRaw: string): Promise<PnrOnSite> {
  const pnr = pnrRaw.trim().toUpperCase();
  const NAME = CRANE_PORTALS[airline].name;
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    let page = await botSessionFor(browser, airline, credentials.username);
    if (!page) {
      const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      page = await craneSignIn(context, airline, credentials).catch((err) => {
        throw err instanceof StaffSignInNeeded ? new Error(err.message) : err;
      });
    }
    page.on("dialog", (d) => void d.dismiss().catch(() => {}));
    await openPnr(page, pnr, NAME, `${CRANE_PORTALS[airline].configModule}-pnr`);
    const text = await page.locator("body").innerText();
    const state = readRebookState(text, (await flightRows(page)).length);
    if (state === "unknown") throw new Error(`${pnr}: the booking page didn't say it was cancelled or that no flights were found, so I stopped. Nothing was changed.`);
    const tables = await tablesOnPage(page);
    // The flight is gone from an expired PNR: it comes from the ticket picture.
    return { state, until: readOptionDate(text), passengers: passengersOnPage(tables), ...contactsOnPage(text, tables), flights: [] };
  } finally {
    await browser.close().catch(() => {});
  }
}
