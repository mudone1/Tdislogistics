import { prisma } from "../../../airline-connectors/storage/prismaClient";
import { StaffSignInNeeded, openSession, sealSession, type SavedSession, type StorageState } from "./savedSession";

/**
 * Where the server keeps the Air Peace sign-in: the app_config table, encrypted
 * (module "airpeace"). Also the "a staff member must sign in again" flag, which
 * the booking desk posts to the control room once.
 */
const MODULE = "airpeace";
const SESSION_KEY = "agent-session";
const ALERT_KEY = "signin-needed";

export interface SignInAlert {
  since: string;
  reason: string;
  announced: boolean;
}

async function read(key: string): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key } } });
  return row?.value ?? null;
}

async function write(key: string, value: string): Promise<void> {
  await prisma.appConfig.upsert({
    where: { module_key: { module: MODULE, key } },
    create: { module: MODULE, key, value },
    update: { value },
  });
}

async function remove(key: string): Promise<void> {
  await prisma.appConfig.deleteMany({ where: { module: MODULE, key } });
}

/** A staff member's new sign-in: stored, and any "sign in again" alert cleared. */
export async function storeSignIn(state: StorageState): Promise<void> {
  await write(SESSION_KEY, sealSession(state));
  await remove(ALERT_KEY);
}

/** The session after a search, so it stays fresh (the alert is left alone). */
export async function refreshSignIn(state: StorageState): Promise<void> {
  await write(SESSION_KEY, sealSession(state));
}

export async function storedSignIn(): Promise<SavedSession> {
  const sealed = await read(SESSION_KEY);
  if (!sealed) throw new StaffSignInNeeded("no-session");
  return openSession(sealed);
}

export async function signInAlert(): Promise<SignInAlert | null> {
  const raw = await read(ALERT_KEY);
  return raw ? (JSON.parse(raw) as SignInAlert) : null;
}

/** Kept from the first time: a later failure doesn't reset "since" or announce it again. */
export async function raiseSignInAlert(reason: string, now: Date = new Date()): Promise<void> {
  if (await signInAlert()) return;
  await write(ALERT_KEY, JSON.stringify({ since: now.toISOString(), reason, announced: false } satisfies SignInAlert));
}

/** The alert once, for the control room; null when there's none or it was already posted. */
export async function takeSignInAlert(): Promise<SignInAlert | null> {
  const alert = await signInAlert();
  if (!alert || alert.announced) return null;
  await write(ALERT_KEY, JSON.stringify({ ...alert, announced: true }));
  return alert;
}
