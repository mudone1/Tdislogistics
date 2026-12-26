import { chromium, type Page } from "playwright";
import { contactsOnPage, passengersOnPage, varsFlightsOnPage, varsState, type PnrOnSite } from "../../../booking-desk/rebookByHand";
import { tablesOnPage } from "../pnrPage";
import { establishSession, type BookOnHoldCredentials } from "./VarsBookOnHold";
import { openBooking, type VarsPortal } from "./VarsReschedule";

// A PNR's names, titles, flights and contacts on United, Enugu Air, Rano Air
// and XeJet, from a TDIS screen recording of United (2026-12-26): the booking,
// then the third of the three blue buttons beside the PNR (folder, tags, list),
// the lists read, and the middle button to go back to the itinerary.
// Never Save, Delete, Add New or Pay Now.

/** Presses the n-th (0-2) of the three icon buttons beside the PNR. False when they aren't there. */
export async function pressView(page: Page, n: 0 | 1 | 2): Promise<boolean> {
  // No named helper in here: the connector's build breaks those inside the page.
  return page.evaluate((index) => {
    for (const box of Array.from(document.querySelectorAll("div, ul, span, nav"))) {
      const buttons = Array.from(box.children)
        .map((c) => (c.matches("a, button, label") ? c : c.querySelector("a, button, label")))
        .filter((c): c is Element => !!c);
      if (buttons.length !== 3 || box.children.length !== 3 || !buttons.every((e) => !(e.textContent ?? "").replace(/[\s\u200b]/g, "") && !!e.querySelector("i, span, svg, img") && (e as HTMLElement).offsetParent !== null)) continue;
      (buttons[index] as HTMLElement).click();
      return true;
    }
    return false;
  }, n);
}

export async function readVarsPnr(portal: VarsPortal, credentials: BookOnHoldCredentials, pnrRaw: string): Promise<PnrOnSite> {
  const pnr = pnrRaw.trim().toUpperCase();
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  try {
    const { page } = await establishSession(browser, portal.loginUrl, portal.requirementsUrl, credentials, portal.logTag, true);
    await page.setViewportSize({ width: 1400, height: 950 });
    await openBooking(page, pnr, portal.logTag);
    return await readVarsLists(page, pnr);
  } finally {
    await browser.close().catch(() => {});
  }
}

/** The booking is open: its lists read, and back to the itinerary. */
export async function readVarsLists(page: Page, pnr: string, now = new Date()): Promise<PnrOnSite> {
  const itinerary = await page.locator("body").innerText();
  if (!(await pressView(page, 2))) throw new Error(`${pnr}: couldn't find the list button beside the PNR.`);
  await page.getByText(/^\s*Contacts\s*$/).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const text = await page.locator("body").innerText();
  const tables = await tablesOnPage(page);
  await pressView(page, 1);
  const listed = varsFlightsOnPage(tables);
  const flights = listed.map((f) => ({ from: f.from, to: f.to, date: f.date, time: f.time, cls: f.cls }));
  const people = passengersOnPage(tables);
  const contacts = contactsOnPage(text, tables);
  console.log(`[vars-pnr] ${pnr}: ${people.length} passenger(s), phone ${contacts.phone ? "yes" : "no"}, email ${contacts.email ? "yes" : "no"}, flights ${listed.map((f) => `${f.from}-${f.to} class ${f.cls ?? "?"} "${f.status}"`).join(", ") || "none"}; lists: ${tables.map((t) => t.headers.filter(Boolean).join("/")).filter(Boolean).join(" | ").slice(0, 400)}`);
  return { ...varsState(`${itinerary}\n${text}`, listed, now), passengers: people, ...contacts, flights };
}
