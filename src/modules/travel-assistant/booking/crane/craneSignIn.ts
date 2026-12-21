import type { BrowserContext, Page } from "playwright";
import { StaffSignInNeeded, readPortalPage } from "../airpeace/savedSession";
import { CRANE_PORTALS, portalUrl, type CraneAirline } from "./cranePortals";

export interface CraneLogin {
  username: string;
  password: string;
}

/** The sign-in page's own message (wrong password, locked account, ...), short. */
export function signInMessage(text: string): string | null {
  const line = text
    .split(/\n+/)
    .map((l) => l.trim())
    .find((l) => /invalid|incorrect|wrong|locked|blocked|expired|not (?:found|valid|authori[sz]ed)|authentication|denied|failed|error/i.test(l) && l.length < 200);
  return line ?? null;
}

/**
 * Signs in with a staff member's saved login, the way a person does: the
 * fields, then Login. The portal may open the signed-in pages in a new window.
 * Returns the signed-in page. A security check, or a refused login, stops it
 * (StaffSignInNeeded, with the page's own words): the control room is asked.
 */
export async function craneSignIn(context: BrowserContext, airline: CraneAirline, login: CraneLogin): Promise<Page> {
  const { name } = CRANE_PORTALS[airline];
  const page = await context.newPage();
  await page.goto(portalUrl(airline), { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector("#USERNAME", { timeout: 20_000 }).catch(() => {});
  const first = await readPortalPage(page);
  if (first === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check on its sign-in page, so I stopped.`);
  if (first === "signed-in") return page;

  await page.locator("#USERNAME").fill(login.username);
  await page.locator("#PASSWORD").fill(login.password);
  const popup = context.waitForEvent("page", { timeout: 15_000 }).catch(() => null);
  await page.locator(".login_button, button:has-text('Login'), input[type=submit][value='Login']").first().click();

  const deadline = Date.now() + 30_000;
  const opened = await popup;
  for (const p of [opened, page]) p?.waitForLoadState("domcontentloaded").catch(() => {});
  while (Date.now() < deadline) {
    for (const p of [opened, page]) {
      if (!p || p.isClosed()) continue;
      const kind = await readPortalPage(p);
      if (kind === "signed-in") return p;
      if (kind === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check after the sign-in, so I stopped.`);
    }
    await page.waitForTimeout(1_000);
  }
  const text = page.isClosed() ? "" : await page.locator("body").innerText().catch(() => "");
  const said = signInMessage(text);
  throw new StaffSignInNeeded("sign-in", `${name} didn't accept the saved login${said ? `. The page says: "${said}"` : ""}.`);
}
