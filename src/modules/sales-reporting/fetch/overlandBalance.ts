import { chromium, type Page } from "playwright";
import { craneBrowserChannel } from "../../travel-assistant/booking/crane/cranePortals";

// Overland Airways' agent balance (TDIS, 2026-12-24, from the user's recording):
// overlandairways.com → Agent Login → /account → "Your Personal Details" →
// "Available deposit: NGN 1,520,932.1".
//
// Edge, openly automated, like the Crane sites. Overland's site sits behind
// Imperva: when it shows its "Additional security check" (hCaptcha), the read
// stops there and says so. The bot never tries to get past it.

const HOME = "https://www.overlandairways.com/";
const ACCOUNT = "https://www.overlandairways.com/account";
const LOG = "overland-balance";

export class OverlandSecurityCheckError extends Error {
  constructor() {
    super("Overland's site asked for a security check (captcha); the bot stops there");
    this.name = "OverlandSecurityCheckError";
  }
}

/** Google's picture challenge is open (its frame is on every page, hidden until then). */
async function challengeShown(page: Page): Promise<boolean> {
  return page.locator("iframe[src*='recaptcha'][src*='bframe']").first().isVisible({ timeout: 1_000 }).catch(() => false);
}

async function stopAtSecurityCheck(page: Page): Promise<void> {
  const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  if (/additional security check is required|I am human|powered by\s*imperva/i.test(text) || (await page.locator("iframe[src*='hcaptcha'], iframe[src*='_Incapsula_Resource']").count()) > 0 || (await challengeShown(page))) {
    throw new OverlandSecurityCheckError();
  }
}

/** "NGN 1,520,932.1" → 1520932.1, from the account page's text. */
export function parseAvailableDeposit(text: string): number | null {
  const m = text.replace(/\s+/g, " ").match(/Available deposit:?\s*(?:NGN|₦)?\s*(-?[\d,]+(?:\.\d+)?)/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export async function fetchOverlandBalance(login: { username: string; password: string }, onFail?: (page: Page) => Promise<void>): Promise<number> {
  const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(HOME, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForTimeout(2_500);
    await stopAtSecurityCheck(page);

    // Cookie banner: non-essential cookies refused.
    await page.locator("#cookieBanner").getByText(/^\s*Reject All\s*$/i).first().click({ timeout: 5_000 }).catch(() => {});

    // --- Agent Login ---
    await page.locator("#agentLogin").click({ timeout: 15_000 });
    const user = page.locator("input[name=userPop02Email]");
    await user.waitFor({ state: "visible", timeout: 15_000 });
    // A space copied along with the login is not part of it.
    await user.fill(login.username.trim());
    await page.locator("input[name=userPop02Password]").fill(login.password.trim());
    await Promise.all([
      page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => {}),
      // The button is the box around the input, which takes the click.
      page.locator(".userPop_submit").filter({ has: page.locator("input[name=agentLogin]") }).click({ timeout: 15_000 }),
    ]);
    // The page holds a hidden phone-menu copy of the link too.
    const logOff = page.getByText(/^\s*Log off\s*$/i).filter({ visible: true }).first();
    const signedIn = await logOff
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!signedIn) await onFail?.(page).catch(() => {});
    await stopAtSecurityCheck(page);
    if (!signedIn) {
      const shown = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
      const err = (await page.locator(".userPop_formError:visible").allInnerTexts().catch(() => [])).join(" ").trim() || shown.match(/(invalid[^.]{0,80}|incorrect[^.]{0,80}|wrong[^.]{0,80})/i)?.[1];
      throw new Error(err ? `Overland refused the login: ${err}` : "Overland's agent sign-in didn't finish");
    }
    console.log(`[${LOG}] signed in`);

    // --- Account page: Your Personal Details → Available deposit ---
    await page.goto(ACCOUNT, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForTimeout(2_000);
    await stopAtSecurityCheck(page);
    let amount = parseAvailableDeposit(await page.locator("body").innerText().catch(() => ""));
    if (amount == null) {
      await page.getByText(/Your Personal Details/i).first().click({ timeout: 15_000 }).catch(() => {});
      await page.getByText(/Available deposit/i).first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
      amount = parseAvailableDeposit(await page.locator("body").innerText().catch(() => ""));
    }
    // Still folded away: the text is in the page even when hidden.
    amount ??= parseAvailableDeposit((await page.locator("body").textContent().catch(() => "")) ?? "");
    if (amount == null) throw new Error("Overland's account page shows no Available deposit");
    console.log(`[${LOG}] ${amount}`);

    // Sign out, so the login isn't left open on the site.
    await logOff.click({ timeout: 5_000 }).catch(() => {});
    return amount;
  } finally {
    await browser.close().catch(() => {});
  }
}
