import { prisma } from "../../../airline-connectors/storage/prismaClient";
import { CRANE_PORTALS, type CraneAirline } from "../crane/cranePortals";
import { StaffSignInNeeded, openSession, sealSession, type SavedSession, type StorageState } from "./savedSession";

/**
 * Where the server keeps each Crane airline's portal sign-in: the app_config
 * table, encrypted (module "airpeace", "aero", "ibom", "arik"). Also the
 * "sign in again" alert, which the booking desk posts to the control room once.
 */
const SESSION_KEY = "agent-session";
const ALERT_KEY = "signin-needed";

export interface SignInAlert {
  since: string;
  reason: string;
  announced: boolean;
}

const where = (airline: CraneAirline, key: string) => ({ module_key: { module: CRANE_PORTALS[airline].configModule, key } });

async function read(airline: CraneAirline, key: string): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: where(airline, key) });
  return row?.value ?? null;
}

async function write(airline: CraneAirline, key: string, value: string): Promise<void> {
  await prisma.appConfig.upsert({
    where: where(airline, key),
    create: { module: CRANE_PORTALS[airline].configModule, key, value },
    update: { value },
  });
}

async function remove(airline: CraneAirline, key: string): Promise<void> {
  await prisma.appConfig.deleteMany({ where: { module: CRANE_PORTALS[airline].configModule, key } });
}

/** A new sign-in: stored, and any "sign in again" alert cleared. */
export async function storeSignIn(state: StorageState, airline: CraneAirline = "AIRPEACE", username?: string): Promise<void> {
  await write(airline, SESSION_KEY, sealSession(state, new Date(), username?.trim().toUpperCase()));
  await remove(airline, ALERT_KEY);
}

/** The session after a search, so it stays fresh (the alert is left alone). */
export async function refreshSignIn(state: StorageState, airline: CraneAirline = "AIRPEACE"): Promise<void> {
  const before = await storedSignIn(airline).catch(() => null); // keep whose login it is
  await write(airline, SESSION_KEY, sealSession(state, new Date(), before?.username));
}

export async function storedSignIn(airline: CraneAirline = "AIRPEACE"): Promise<SavedSession> {
  const sealed = await read(airline, SESSION_KEY);
  if (!sealed) throw new StaffSignInNeeded("no-session");
  return openSession(sealed);
}

export async function forgetSignIn(airline: CraneAirline): Promise<void> {
  await remove(airline, SESSION_KEY);
}

/** A staff member saved a new login: try the portal again. */
export async function clearSignInAlert(airline: CraneAirline): Promise<void> {
  await remove(airline, ALERT_KEY);
}

export async function signInAlert(airline: CraneAirline = "AIRPEACE"): Promise<SignInAlert | null> {
  const raw = await read(airline, ALERT_KEY);
  return raw ? (JSON.parse(raw) as SignInAlert) : null;
}

/** Kept from the first time: a later failure doesn't reset "since" or announce it again. */
export async function raiseSignInAlert(reason: string, airline: CraneAirline = "AIRPEACE", now: Date = new Date()): Promise<void> {
  if (await signInAlert(airline)) return;
  await write(airline, ALERT_KEY, JSON.stringify({ since: now.toISOString(), reason, announced: false } satisfies SignInAlert));
}

/** The alert once, for the control room; null when there's none or it was already posted. */
export async function takeSignInAlert(airline: CraneAirline = "AIRPEACE"): Promise<SignInAlert | null> {
  const alert = await signInAlert(airline);
  if (!alert || alert.announced) return null;
  await write(airline, ALERT_KEY, JSON.stringify({ ...alert, announced: true }));
  return alert;
}
