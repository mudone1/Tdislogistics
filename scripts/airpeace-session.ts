/**
 * Air Peace agent portal: sign in once, then check the saved sign-in.
 *   signin  opens a window; a staff member signs in, then presses Enter here
 *   check   opens the portal with the saved sign-in (books nothing, clicks nothing)
 *   search LOS ABV 2026-12-24   one search with the saved sign-in (picks nothing)
 *   upload  sends the saved sign-in to the bot's server (database, encrypted)
 *   forget  deletes the saved sign-in on this computer
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { chromium, type BrowserContext, type Page } from "playwright";
import { storeSignIn } from "../src/modules/travel-assistant/booking/airpeace/sessionStore";
import { searchAirPeace } from "../src/modules/travel-assistant/booking/airpeace/AirPeaceSearch";
import { AIRPEACE_PORTAL_URL, StaffSignInNeeded, forgetSavedSession, loadSession, readPortalPage, requireSignedIn, saveSession } from "../src/modules/travel-assistant/booking/airpeace/savedSession";

const DIR = join(__dirname, "..", ".airline-sessions");
const FILE = join(DIR, "airpeace.enc");

async function signedInPage(context: BrowserContext): Promise<Page | null> {
  for (const page of [...context.pages()].reverse()) if ((await readPortalPage(page)) === "signed-in") return page;
  return null;
}

/** Menu names and field names only (no values), to build the search from. */
async function writeMap(page: Page): Promise<void> {
  const frames = [];
  for (const f of page.frames()) {
    frames.push({
      address: f.url().split("?")[0],
      items: await f
        .evaluate(() =>
          Array.from(document.querySelectorAll("a, button, input, select")).slice(0, 400).map((e) => ({
            tag: e.tagName, id: e.id, name: e.getAttribute("name"), type: e.getAttribute("type"),
            label: /^(A|BUTTON)$/.test(e.tagName) ? (e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) : null,
          }))
        )
        .catch(() => []),
    });
  }
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, "airpeace-map.json"), JSON.stringify(frames, null, 1));
}

async function check(savedFrom?: string): Promise<void> {
  const { savedAt, state } = loadSession(FILE);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext({ storageState: state });
    const page = await context.newPage();
    await page.goto(savedFrom ?? AIRPEACE_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);
    const kind = await readPortalPage(page);
    console.log(`Saved ${savedAt}. The robot sees: ${kind}`);
    requireSignedIn(kind);
    await writeMap(page);
    console.log("The saved sign-in works for the robot. Nothing was searched or booked.");
  } finally {
    await browser.close();
  }
}

async function signin(): Promise<void> {
  if (!process.env.CONNECTOR_ENCRYPTION_KEY) throw new Error("CONNECTOR_ENCRYPTION_KEY is missing, so the sign-in couldn't be saved safely.");
  const browser = await chromium.launch({ channel: "msedge", headless: false });
  let address = AIRPEACE_PORTAL_URL;
  try {
    const context = await browser.newContext({ viewport: null });
    await (await context.newPage()).goto(AIRPEACE_PORTAL_URL, { waitUntil: "domcontentloaded" });
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("\nSign in to Air Peace in the window that opened.\nWhen you see your dashboard, come back here and press Enter: ");
    rl.close();
    const page = await signedInPage(context);
    if (!page) throw new Error("I couldn't see a signed-in page, so nothing was saved. Please run it again.");
    address = page.url();
    await writeMap(page);
    const state = await context.storageState();
    saveSession(FILE, state);
    console.log("Signed in and saved (encrypted). Checking the robot can use it...");
    // Checked while the window is still open: closing it can end the session.
    await check(address);
    await upload();
  } finally {
    await browser.close();
  }
}

async function upload(): Promise<void> {
  const { state } = loadSession(FILE);
  await storeSignIn(state);
  console.log("Sent to the bot. Air Peace quotes will use the agent portal from the next Q.");
}

async function search(from = "", to = "", dateISO = ""): Promise<void> {
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) throw new Error("Use: search LOS ABV 2026-12-24");
  const { state } = loadSession(FILE);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await (await browser.newContext({ storageState: state })).newPage();
    const flights = await searchAirPeace(page, { from, to, dateISO });
    console.log(
      flights.length
        ? flights.map((f) => `${f.flightNo}  ${f.departs.slice(11)}-${f.arrives.slice(11)}  ${f.fare.toLocaleString("en-NG")} ${f.currency}`).join("\n")
        : "No Air Peace flights that day."
    );
  } finally {
    await browser.close();
  }
}

const command = process.argv[2];
(command === "signin"
  ? signin()
  : command === "check"
    ? check(process.argv[3])
    : command === "search"
      ? search(process.argv[3], process.argv[4], process.argv[5])
      : command === "upload"
        ? upload()
        : command === "forget"
        ? Promise.resolve(forgetSavedSession(FILE))
        : Promise.reject(new Error("Use: signin, check, search, upload or forget")))
  .catch((err) => {
    console.error(err instanceof StaffSignInNeeded ? `Stopped: ${err.message}` : err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 200).unref());
