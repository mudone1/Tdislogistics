import type { WorkerStatus } from "./overlandStatus";
import { prisma } from "../../../airline-connectors/storage/prismaClient";

// What the website, the bot and the Overland helper share (TDIS, 2026-12-24).
//
// Overland bookings run in a visible Edge window on a TDIS office computer
// (scripts/overland-helper.ts), where a person can complete Overland's own
// security check. The job itself is the ordinary booking_jobs row; the rest
// (is the helper on, is a check waiting, the step log, the second picture)
// lives in app_config under "overland", so no table was added.

const MODULE = "overland";
const HELPER_KEY = "helper";
export const HELPER_STALE_MS = 90_000; // no sign of life for this long: the computer is off
export const HELPER_LOST_MS = 180_000; // ... during a booking

export interface OverlandJobState {
  status: WorkerStatus;
  /** The last step confirmed on Overland's site. */
  confirmed: string | null;
  /** The hold was sent to Overland: from here a second try could book twice. */
  holdPressed: boolean;
  log: { at: string; step: string }[];
}

const EMPTY: OverlandJobState = { status: "processing", confirmed: null, holdPressed: false, log: [] };

async function read(key: string): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key } } });
  return row?.value ?? null;
}

async function write(key: string, value: string): Promise<void> {
  await prisma.appConfig.upsert({ where: { module_key: { module: MODULE, key } }, update: { value }, create: { module: MODULE, key, value } });
}

export async function helperBeat(computer: string, pid: number): Promise<void> {
  await write(HELPER_KEY, JSON.stringify({ at: new Date().toISOString(), computer, pid }));
}

/** The helper that last showed it was running. */
export async function lastHelper(): Promise<{ computer?: string; pid?: number }> {
  try {
    return JSON.parse((await read(HELPER_KEY)) ?? "{}") as { computer?: string; pid?: number };
  } catch {
    return {};
  }
}

/** Milliseconds since the helper last showed it is running (Infinity: never). */
export async function helperSilentFor(now = Date.now()): Promise<number> {
  try {
    const at = Date.parse((JSON.parse((await read(HELPER_KEY)) ?? "{}") as { at?: string }).at ?? "");
    return Number.isNaN(at) ? Infinity : now - at;
  } catch {
    return Infinity;
  }
}

export async function readJobState(jobId: string): Promise<OverlandJobState> {
  try {
    return { ...EMPTY, ...(JSON.parse((await read(`job:${jobId}`)) ?? "{}") as Partial<OverlandJobState>) };
  } catch {
    return EMPTY;
  }
}

export async function writeJobState(jobId: string, state: OverlandJobState): Promise<void> {
  await write(`job:${jobId}`, JSON.stringify(state));
}

/** The passengers' picture (the job row holds the first one). */
export async function saveSecondPicture(jobId: string, png: Uint8Array): Promise<void> {
  await write(`picture:${jobId}`, Buffer.from(png).toString("base64"));
}

export async function secondPicture(jobId: string): Promise<Buffer | null> {
  const v = await read(`picture:${jobId}`);
  return v ? Buffer.from(v, "base64") : null;
}

/** Pictures older than a week are cleared; the logs stay. */
export async function clearOldPictures(now = Date.now()): Promise<void> {
  await prisma.appConfig.deleteMany({ where: { module: MODULE, key: { startsWith: "picture:" }, updatedAt: { lt: new Date(now - 7 * 86_400_000) } } });
}

export const HOLD_UNCLEAR = "HOLD_UNCLEAR";

/** Why a booking stopped when the helper's computer went away. */
export function lostHelperReason(state: Pick<OverlandJobState, "holdPressed">): string {
  return state.holdPressed
    ? `${HOLD_UNCLEAR}: the Overland booking computer went off just after the hold was sent. Check "Your bookings" on Overland before trying again`
    : "The Overland booking computer went off before anything was held. Turn it on, then send the request again";
}
