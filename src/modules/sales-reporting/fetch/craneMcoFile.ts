import { chromium, type Page } from "playwright";
import { botSessionFor } from "../../travel-assistant/booking/airpeace/AirPeaceBookOnHold";
import { requireSignedIn, readPortalPage, StaffSignInNeeded } from "../../travel-assistant/booking/airpeace/savedSession";
import { CRANE_PORTALS, craneBrowserChannel, portalUrl, type CraneAirline } from "../../travel-assistant/booking/crane/cranePortals";
import { craneSignIn, type CraneLogin } from "../../travel-assistant/booking/crane/craneSignIn";

/**
 * One day's "MCO INVOICE REPORT" from a Crane agent portal (Air Peace, Aero,
 * Ibom, Arik), as TDIS staff get it (recording, 2026-12-22):
 *   Invoice List (InvManagement.jsp): "TOTAL BALANCE NGN : 1883611.65" and
 *     the agency's invoice (INV4010026571)
 *   the invoice -> ManageMCO.jsp: Start Date and End Date = the day,
 *     "Search MCO", then "Download" -> MCO4010026571.xls
 * Checked live on Air Peace that day (21 Dec: 61 rows). The page also has
 * "Add INVT" (a payment form): the bot never touches it.
 */

export interface CraneMcoFile {
  airline: CraneAirline;
  day: string; // YYYY-MM-DD
  name: string; // "MCO4010026571.xls"
  buffer: Buffer;
  /** "TOTAL BALANCE NGN : 1883611.65" on the Invoice List; null when not shown. */
  balance: number | null;
}

/** "**TOTAL BALANCE NGN : 1883611.65" → 1883611.65. */
export function readTotalBalance(text: string): number | null {
  const m = /TOTAL\s+BALANCE\s*(?:NGN)?\s*:?\s*(-?[\d,]+(?:\.\d+)?)/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");

export async function fetchCraneMcoFile(airline: CraneAirline, login: CraneLogin, day: string): Promise<CraneMcoFile> {
  const NAME = CRANE_PORTALS[airline].name;
  const LOG = `${CRANE_PORTALS[airline].configModule}-mco`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Bad day "${day}"`);
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    let page: Page | null = await botSessionFor(browser, airline, login.username);
    if (!page) {
      const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
      page = await craneSignIn(context, airline, login).catch((err) => {
        throw err instanceof StaffSignInNeeded ? new Error(err.message) : err;
      });
    }
    page.on("dialog", (d) => {
      console.log(`[${LOG}] dialog: "${d.message()}" — closed`);
      d.dismiss().catch(() => {});
    });

    // --- Invoice List: the balance and the agency's invoice ---
    await page.goto(portalUrl(airline, "InvManagement.jsp?resetErrors=T"), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    requireSignedIn(await readPortalPage(page), NAME);
    const balance = readTotalBalance(await page.locator("body").innerText());
    const invoice = page.locator("a[href*='ManageMCO']", { hasText: /INV\d+/ }).first();
    if (!(await invoice.count())) throw new Error(`${NAME}'s Invoice List shows no invoice.`);
    await Promise.all([page.waitForURL(/ManageMCO/i, { timeout: 30_000 }), invoice.click()]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});

    // --- The day's entries, then the file ---
    await page.fill("#SEARCH_START_INV_DATE", dmy(day));
    await page.fill("#SEARCH_END_INV_DATE", dmy(day));
    await Promise.all([page.waitForLoadState("domcontentloaded"), page.locator("div[onclick*=searchMCO]").first().click()]);
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
    const shown = await page.locator("#SEARCH_START_INV_DATE").inputValue().catch(() => "");
    if (shown && shown !== dmy(day)) throw new Error(`${NAME}'s invoice page didn't keep the date ${dmy(day)}.`);
    const link = page.locator("a[href*='getFile']").first();
    if (!(await link.count())) throw new Error(`${NAME} showed no Download link for ${dmy(day)}.`);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), link.click()]);
    const path = await download.path();
    if (!path) throw new Error(`${NAME}'s download didn't arrive.`);
    const { readFile } = await import("fs/promises");
    const buffer = await readFile(path);
    console.log(`[${LOG}] ${day}: ${download.suggestedFilename()} ${buffer.byteLength} bytes, balance ${balance ?? "not shown"}`);
    return { airline, day, name: download.suggestedFilename() || `MCO-${airline}-${day}.xls`, buffer, balance };
  } finally {
    await browser.close().catch(() => {});
  }
}
