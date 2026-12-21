import type { BrowserContext, Dialog, Page } from "playwright";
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
 * The login is already signed in somewhere else: Air Peace asks "An Active
 * session exist for your user; system kill other session are you sure?". The
 * robot answers no, so it never signs out a staff member working on the portal.
 * Not a reason to ask for a new login: a quote falls back, a booking says why.
 */
export class ActiveSessionElsewhere extends Error {
  constructor(airlineName: string) {
    super(`${airlineName} says this login is already signed in somewhere else (a staff member or another browser), so I didn't sign it out. Please sign out of the ${airlineName} portal, or pick another login, and try again.`);
    this.name = "ActiveSessionElsewhere";
  }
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

  // The portal answers in pop-ups: a wrong password, or "an active session
  // exists" (see ActiveSessionElsewhere). Each is read, then closed.
  const said: string[] = [];
  let elsewhere = false;
  const onDialog = (d: Dialog) => {
    said.push(d.message());
    if (/active session exist/i.test(d.message())) elsewhere = true;
    d.dismiss().catch(() => {});
  };
  page.on("dialog", onDialog);
  try {
    return await submitSignIn(context, page, name, login, said, () => elsewhere);
  } finally {
    page.off("dialog", onDialog);
  }
}

async function submitSignIn(context: BrowserContext, page: Page, name: string, login: CraneLogin, said: string[], elsewhere: () => boolean): Promise<Page> {
  await page.locator("#USERNAME").fill(login.username);
  await page.locator("#PASSWORD").fill(login.password);
  const popup = context.waitForEvent("page", { timeout: 15_000 }).catch(() => null);
  await page.locator(".login_button, button:has-text('Login'), input[type=submit][value='Login']").first().click();

  const deadline = Date.now() + 30_000;
  const opened = await popup;
  for (const p of [opened, page]) p?.waitForLoadState("domcontentloaded").catch(() => {});
  while (Date.now() < deadline) {
    if (elsewhere()) throw new ActiveSessionElsewhere(name);
    for (const p of [opened, page]) {
      if (!p || p.isClosed()) continue;
      const kind = await readPortalPage(p);
      if (kind === "signed-in") return p;
      if (kind === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check after the sign-in, so I stopped.`);
    }
    await page.waitForTimeout(1_000);
  }
  const text = page.isClosed() ? "" : await page.locator("body").innerText().catch(() => "");
  if (elsewhere()) throw new ActiveSessionElsewhere(name);
  const words = said.filter((m) => m.trim()).slice(-1)[0]?.replace(/^\*+/, "").trim() ?? signInMessage(text);
  throw new StaffSignInNeeded("sign-in", `${name} didn't accept the saved login${words ? `. The page says: "${words}"` : ""}.`);
}
