import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { BrowserContext, Page } from "playwright";
import { decryptSecret, encryptSecret } from "../../../airline-connectors/services/CredentialService";

/**
 * Air Peace agent portal, signed in once by a person (TDIS, 2026-12-21).
 *
 * A staff member signs in themselves in a normal window; only the signed-in
 * session is kept, encrypted. The robot never types the password and never
 * hides that it is a robot: when the portal asks for a sign-in or shows a
 * security check, it stops and a person is asked. Cloudflare's own cookies are
 * left out on purpose, so a check a person passed isn't passed on to the robot.
 */
export const AIRPEACE_PORTAL_URL = "https://book-airpeace.crane.aero/";

export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
export type PortalPage = "signed-in" | "sign-in" | "security-check" | "unknown";

export class StaffSignInNeeded extends Error {
  constructor(readonly reason: Exclude<PortalPage, "signed-in"> | "no-session", detail?: string, airlineName = "Air Peace") {
    super(
      detail ??
        (reason === "security-check"
          ? `${airlineName} showed a security check, so I stopped. A person has to deal with it, or ${airlineName} has to allow our robot.`
          : `${airlineName} needs a staff member to sign in again.`)
    );
    this.name = "StaffSignInNeeded";
  }
}

/** The portal refused the login's password: that login isn't tried again until a new one is saved. */
export class PasswordRefused extends StaffSignInNeeded {
  constructor(detail: string) {
    super("sign-in", detail);
    this.name = "PasswordRefused";
  }
}

const SECURITY_COOKIE = /^(?:cf_|__cf|_cf)/i;

export function withoutSecurityCookies(state: StorageState): StorageState {
  return { ...state, cookies: state.cookies.filter((c) => !SECURITY_COOKIE.test(c.name)) };
}

export interface SavedSession {
  savedAt: string;
  state: StorageState;
  /** The agent login it is signed in with (kept since 2026-12-21; older sessions have none). */
  username?: string;
}

/** Encrypted, without the security check's cookies. */
export function sealSession(state: StorageState, now: Date = new Date(), username?: string): string {
  return encryptSecret(JSON.stringify({ savedAt: now.toISOString(), state: withoutSecurityCookies(state), ...(username ? { username } : {}) }));
}

export function openSession(sealed: string): SavedSession {
  return JSON.parse(decryptSecret(sealed));
}

export function saveSession(file: string, state: StorageState, now: Date = new Date()): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, sealSession(state, now), { mode: 0o600 });
}

export function loadSession(file: string): SavedSession {
  if (!existsSync(file)) throw new StaffSignInNeeded("no-session");
  return openSession(readFileSync(file, "utf8"));
}

export function forgetSavedSession(file: string): void {
  rmSync(file, { force: true });
}

/** What a page of the portal is, from its title, its text and whether it has a password box. */
export function classifyPortalPage(p: { title: string; text: string; hasPassword: boolean }): PortalPage {
  if (/just a moment|attention required/i.test(p.title) || /verify(?:ing)? (?:that )?you are (?:a )?human|checking your browser|needs to review the security of your connection/i.test(p.text)) {
    return "security-check";
  }
  if (p.hasPassword) return "sign-in";
  if (/session (?:has )?(?:expired|timed? ?out)|please log ?in/i.test(p.text)) return "sign-in";
  if (/\blog\s*-?\s*out\b|\bsign\s*-?\s*out\b|\breports\b/i.test(p.text)) return "signed-in";
  return "unknown";
}

/**
 * Waits for the search form, or for the sign-in page shown in its place. Only
 * the form was waited for, so a session that had run out cost 20 seconds
 * before each new sign-in (TDIS, 2026-12-23).
 */
export async function waitForSearchForm(page: Page, timeout = 20_000): Promise<void> {
  await page
    .waitForFunction(
      () => {
        if (document.querySelector("#depPort")) return true;
        if (document.readyState === "loading") return false;
        const box = document.querySelector<HTMLElement>("input[type=password i]");
        if (box && box.offsetParent !== null) return true;
        return /session (?:has )?(?:expired|timed? ?out)|please log ?in/i.test(document.body?.innerText ?? "");
      },
      undefined,
      { timeout, polling: 250 }
    )
    .catch(() => {});
}

/** The portal opens in frames and a pop-up, so every frame is read. */
export async function readPortalPage(page: Page): Promise<PortalPage> {
  const title = await page.title().catch(() => "");
  let text = "";
  let hasPassword = false;
  for (const frame of page.frames()) {
    text += `\n${await frame.locator("body").innerText({ timeout: 3000 }).catch(() => "")}`;
    hasPassword ||= await frame.locator('input[type="password" i]').first().isVisible().catch(() => false);
  }
  return classifyPortalPage({ title, text, hasPassword });
}

/** The airline's name goes in the message: it once said "Air Peace" on Ibom (2026-12-22). */
export function requireSignedIn(kind: PortalPage, airlineName = "Air Peace"): void {
  if (kind !== "signed-in") throw new StaffSignInNeeded(kind, undefined, airlineName);
}
