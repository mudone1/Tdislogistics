import type { BrowserContext, Dialog, Page } from "playwright";
import { PasswordRefused, StaffSignInNeeded, readPortalPage } from "../airpeace/savedSession";
import { markRefusedLogin, refusedLogin } from "../airpeace/sessionStore";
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
 * "**An Active session exist for your user; system kill other session are you
 * sure?": the login is signed in somewhere else. TDIS's instruction
 * (2026-12-22): always press OK, on Air Peace, Aero, Ibom and Arik. That ends
 * the other session, a staff member's included.
 */
export const isActiveSessionQuestion = (message: string) => /active session exist/i.test(message);

/**
 * Signs in with a staff member's saved login, the way a person does: the
 * fields, then Login. The portal may open the signed-in pages in a new window.
 * Returns the signed-in page. A security check, or a refused login, stops it
 * (StaffSignInNeeded, with the page's own words): the control room is asked.
 */
export async function craneSignIn(context: BrowserContext, airline: CraneAirline, login: CraneLogin): Promise<Page> {
  const { name } = CRANE_PORTALS[airline];
  // A password the portal refused before is not tried again (TDIS, 2026-12-22).
  const refused = await refusedLogin(airline, login.username).catch(() => null);
  if (refused) throw new PasswordRefused(refusedText(name));
  const page = await context.newPage();
  await page.goto(portalUrl(airline), { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector("#USERNAME", { timeout: 20_000 }).catch(() => {});
  const first = await readPortalPage(page);
  if (first === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check on its sign-in page, so I stopped.`);
  if (first === "signed-in") return page;

  // The portal answers in pop-ups: "an active session exists" gets OK (see
  // isActiveSessionQuestion); any other (a wrong password) is read and closed.
  const said: string[] = [];
  const onDialog = (d: Dialog) => {
    if (isActiveSessionQuestion(d.message())) {
      console.log(`[${CRANE_PORTALS[airline].configModule}-signin] ${name}: the login was signed in elsewhere; pressed OK to end that session`);
      d.accept().catch(() => {});
      return;
    }
    said.push(d.message());
    d.dismiss().catch(() => {});
  };
  page.on("dialog", onDialog);
  const opened: Page[] = [];
  const onPage = (p: Page) => {
    opened.push(p);
    p.on("dialog", onDialog); // a window the sign-in opens
  };
  context.on("page", onPage);
  try {
    return await submitSignIn(context, airline, page, name, login, said);
  } finally {
    // Off every window, the signed-in one too: left on, it pressed Cancel on the
    // reschedule's "Are you sure You want to change selected flight ?" (2026-12-22).
    page.off("dialog", onDialog);
    for (const p of opened) p.off("dialog", onDialog);
    context.off("page", onPage);
  }
}

/** The portal's words mean the username or password is wrong (or the account is locked). */
export function isPasswordRefusal(words: string): boolean {
  return /password|invalid|incorrect|wrong|locked|authenticat/i.test(words);
}

const refusedText = (name: string) =>
  `${name} refused this login's password, so I've stopped using it. The staff member needs to reset their ${name} password on the Airline Connector page.`;

async function submitSignIn(context: BrowserContext, airline: CraneAirline, page: Page, name: string, login: CraneLogin, said: string[]): Promise<Page> {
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
  const words = said.filter((m) => m.trim()).slice(-1)[0]?.replace(/^\*+/, "").trim() ?? signInMessage(text);
  if (words && isPasswordRefusal(words)) {
    await markRefusedLogin(airline, login.username, words).catch((err) => console.warn(`[crane-signin] couldn't save the refused login: ${err}`));
    throw new PasswordRefused(`${refusedText(name)} The page says: "${words}"`);
  }
  throw new StaffSignInNeeded("sign-in", `${name} didn't accept the saved login${words ? `. The page says: "${words}"` : ""}.`);
}
