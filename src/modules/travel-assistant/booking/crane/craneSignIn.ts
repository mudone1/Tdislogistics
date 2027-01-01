import type { BrowserContext, Dialog, Page } from "playwright";
import { loginKey, releaseLogin, type Borrower } from "../heldChange";
import { PasswordRefused, StaffSignInNeeded, readPortalPage } from "../airpeace/savedSession";
import { markRefusedLogin, refusedLogin } from "../airpeace/sessionStore";
import { passwordStillSaved } from "../../../airline-connectors/services/savedLogins";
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

/** Someone is signed in with this login, and the caller asked not to end their session. */
export class LoginInUse extends Error {
  constructor(name: string) {
    super(`This ${name} login is signed in somewhere else.`);
    this.name = "LoginInUse";
  }
}

/**
 * The portal neither opened nor refused the sign-in in the time given. Not
 * the password: another login can work seconds later (Air Peace, TDIS,
 * 2026-12-29).
 */
export class SignInUnanswered extends StaffSignInNeeded {
  constructor(name: string, waitedMs: number) {
    super("sign-in", `${name}'s site didn't answer the sign-in within ${Math.round(waitedMs / 1000)} seconds.`);
    this.name = "SignInUnanswered";
  }
}

/**
 * The password ran out: the portal signs in, but opens only "You Need To Change
 * Your Password" (Aero, TDIS, 2027-01-01; it was reported as no answer). Only
 * its owner changes it, so the bot says so and stops.
 */
export class PasswordExpired extends StaffSignInNeeded {
  constructor(name: string) {
    super("sign-in", `${name} wants a new password for this login, so nothing can be done with it yet. Its owner needs to sign in on ${name}'s own site, change the password there, then save the new one on the Airline Connector page.`);
    this.name = "PasswordExpired";
  }
}

export const asksNewPassword = (text: string): boolean => /you\s+need\s+to\s+change\s+your\s+password/i.test(text);

/**
 * A wrong password said on a page of its own, not in a pop-up (Error.jsp, Aero,
 * TDIS, 2027-01-01): "Your username or password missing. Please try again.8
 * attempst left!". It was taken for no answer, so the login would have been
 * tried until the airline locked it. Its other errors ("Error Code:NOK") aren't one.
 */
export function refusalPage(text: string): string | null {
  if (!/user\s?name or password (?:is |are )?(?:missing|wrong|invalid|incorrect)/i.test(text)) return null;
  const words = /your user\s?name or password[^\n]*?(?=\s*(?:please contact|go back|\n|$))/i.exec(text)?.[0].trim();
  return words || "Your username or password is wrong";
}

async function windowText(page: Page): Promise<string> {
  const texts = await Promise.all(page.frames().map((f) => f.locator("body").innerText({ timeout: 2000 }).catch(() => "")));
  return texts.join("\n");
}

const UNANSWERED_MS = 30 * 60_000;
const unanswered = new Map<string, number>();

/** This login's sign-in got no answer, or its password had run out, in the last half hour: another is tried before it. */
export function recentlyUnanswered(airline: CraneAirline, username: string, now = Date.now()): boolean {
  return now - (unanswered.get(loginKey(airline, username)) ?? -Infinity) < UNANSWERED_MS;
}

export interface SignInOptions {
  /** How long to wait for the signed-in pages; 60 seconds when left out. */
  waitMs?: number;
  /** A quote on a login of someone who may be at work: Cancel to "an active session exists" (LoginInUse). */
  leaveOthers?: boolean;
  borrower?: Borrower;
}

/**
 * Signs in with a staff member's saved login, the way a person does: the
 * fields, then Login. The portal may open the signed-in pages in a new window.
 * Returns the signed-in page. A security check, or a refused login, stops it
 * (StaffSignInNeeded, with the page's own words): the control room is asked.
 */
export async function craneSignIn(context: BrowserContext, airline: CraneAirline, login: CraneLogin, options: SignInOptions = {}): Promise<Page> {
  const { name } = CRANE_PORTALS[airline];
  // A password the portal refused before is not tried again (TDIS, 2026-12-22).
  const refused = await refusedLogin(airline, login.username).catch(() => null);
  if (refused) throw new PasswordRefused(refusedText(name));
  await releaseLogin(loginKey(airline, login.username), options.borrower); // signing in ends its other session
  const page = await context.newPage();
  await page.goto(portalUrl(airline), { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector("#USERNAME", { timeout: 20_000 }).catch(() => {});
  const first = await readPortalPage(page);
  if (first === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check on its sign-in page, so I stopped.`);
  if (first === "signed-in") return page;

  // The portal answers in pop-ups: "an active session exists" gets OK (see
  // isActiveSessionQuestion); any other (a wrong password) is read and closed.
  const said: string[] = [];
  let inUse = false;
  const onDialog = (d: Dialog) => {
    if (isActiveSessionQuestion(d.message()) && options.leaveOthers) {
      inUse = true;
      d.dismiss().catch(() => {});
      return;
    }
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
    return await submitSignIn(context, airline, page, name, login, said, () => inUse, options.waitMs);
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

const SIGN_IN_WAIT_MS = 60_000;

/** The windows to check for the signed-in pages: any the sign-in opened (newest first), then the sign-in page. */
export function windowsToWatch<P extends { isClosed(): boolean }>(all: P[], signInPage: P): P[] {
  return [...all.filter((p) => p !== signInPage).reverse(), signInPage].filter((p) => !p.isClosed());
}

/** What the windows showed when the sign-in got no answer, without the login or the address's session. */
async function logWindows(context: BrowserContext, airline: CraneAirline, login: CraneLogin): Promise<void> {
  for (const p of context.pages()) {
    const url = p.url().replace(/[?;#].*$/, "");
    const title = await p.title().catch(() => "");
    const text = await p.locator("body").innerText({ timeout: 2000 }).catch(() => "(page not read)");
    const shown = text.replace(/\s+/g, " ").slice(0, 200).split(login.password).join("***").replace(new RegExp(login.username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "***");
    console.warn(`[${CRANE_PORTALS[airline].configModule}-signin] no answer; window ${url} "${title}": ${shown}`);
  }
}

async function submitSignIn(context: BrowserContext, airline: CraneAirline, page: Page, name: string, login: CraneLogin, said: string[], inUse: () => boolean, waitMs = SIGN_IN_WAIT_MS): Promise<Page> {
  await page.locator("#USERNAME").fill(login.username);
  await page.locator("#PASSWORD").fill(login.password);
  await page.locator(".login_button, button:has-text('Login'), input[type=submit][value='Login']").first().click();

  // Arik, 2026-12-23 13:40: the site was slow, and the job failed as "didn't
  // accept the saved login" with no refusal on the page. Only a window that
  // opened within 15s was watched, for 30s. Now every window of the sign-in
  // is checked on each pass, a late one included, for up to 60s; a password
  // refusal in a pop-up ends the wait at once.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (inUse()) throw new LoginInUse(name);
    if (said.some((m) => isPasswordRefusal(m))) break;
    for (const p of windowsToWatch(context.pages(), page)) {
      const kind = await readPortalPage(p);
      if (kind === "signed-in") {
        unanswered.delete(loginKey(airline, login.username));
        return p;
      }
      if (kind === "security-check") throw new StaffSignInNeeded("security-check", `${name} showed a security check after the sign-in, so I stopped.`);
      const shown = await windowText(p);
      const refusal = refusalPage(shown);
      if (refusal) {
        said.push(refusal); // ends the wait, and the login isn't tried again
        break;
      }
      if (asksNewPassword(shown)) {
        unanswered.set(loginKey(airline, login.username), Date.now()); // other logins are tried before it
        throw new PasswordExpired(name);
      }
    }
    await new Promise((r) => setTimeout(r, 1_000)); // the sign-in page may have closed
  }
  const text = page.isClosed() ? "" : await page.locator("body").innerText().catch(() => "");
  const words = said.filter((m) => m.trim()).slice(-1)[0]?.replace(/^\*+/, "").trim() ?? signInMessage(text);
  if (words && isPasswordRefusal(words)) {
    // An old password, changed on the Airline Connector page while this signed
    // in, doesn't block the new one (TDIS, 2026-12-28).
    if (await passwordStillSaved(airline, login).catch(() => true)) {
      await markRefusedLogin(airline, login.username, words).catch((err) => console.warn(`[crane-signin] couldn't save the refused login: ${err}`));
    }
    throw new PasswordRefused(`${refusedText(name)} The page says: "${words}"`);
  }
  if (!words) {
    unanswered.set(loginKey(airline, login.username), Date.now());
    await logWindows(context, airline, login);
    throw new SignInUnanswered(name, waitMs);
  }
  throw new StaffSignInNeeded("sign-in", `${name} didn't accept the saved login${words ? `. The page says: "${words}"` : ""}.`);
}
