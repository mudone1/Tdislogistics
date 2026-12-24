import { prisma } from "../../../airline-connectors/storage/prismaClient";

// Overland's security check as a record of its own (TDIS, 2026-12-24): which
// booking it belongs to, who in TDIS is handling it, and everything that
// happened. One person has it at a time. Kept in app_config ("overland",
// "verify:<job id>"), so no table was added.
//
// The check itself is completed by a person in the Edge window on the booking
// computer. Nothing here opens, passes or shares it.

export type CheckKind = "hcaptcha" | "recaptcha" | "imperva";
export interface Staff { id: string; name: string } // WhatsApp number, and the name shown with it
export type CheckOutcome = "completed" | "expired" | "cancelled" | "failed";

export interface VerificationRequest {
  id: string;
  jobId: string;
  code: string; // what staff type: "take OF-7F3K"
  kind: CheckKind;
  where: string;
  worker: string; // the computer whose Edge window shows it
  openedAt: string;
  closesAt: string;
  assigned: (Staff & { at: string }) | null;
  outcome: CheckOutcome | null; // null: still open
  closedAt: string | null;
  events: { at: string; who: string; what: string }[];
}

export const CHECK_LIMIT_MS = 20 * 60_000;
/** Taken but not completed for this long: someone else may take it over. */
export const OWNER_LAPSE_MS = 8 * 60_000;

export const checkCode = (jobId: string) => `OF-${jobId.slice(-4).toUpperCase()}`;
export const openOf = (list: VerificationRequest[]) => list.find((v) => !v.outcome) ?? null;

export function opened(list: VerificationRequest[], jobId: string, kind: CheckKind, where: string, worker: string, now = Date.now()): VerificationRequest[] {
  if (openOf(list)) return list;
  const at = new Date(now).toISOString();
  // The same person carries on when a booking meets a second check.
  const before = list.at(-1)?.assigned ?? null;
  return [...list, { id: `${jobId}-${list.length + 1}`, jobId, code: checkCode(jobId), kind, where, worker, openedAt: at, closesAt: new Date(now + CHECK_LIMIT_MS).toISOString(), assigned: before && { ...before, at }, outcome: null, closedAt: null, events: [{ at, who: worker, what: `${kind} check opened at ${where}` }] }];
}

export function closed(list: VerificationRequest[], outcome: CheckOutcome, now = Date.now()): VerificationRequest[] {
  const at = new Date(now).toISOString();
  return list.map((v) => (v.outcome ? v : { ...v, outcome, closedAt: at, events: [...v.events, { at, who: v.worker, what: `${outcome}; ${v.assigned ? `handled by ${v.assigned.name} (${v.assigned.id})` : "nobody had taken it"}` }] }));
}

export type ClaimResult = { result: "yours" | "taken" | "closed" | "not-yours" | "released"; request: VerificationRequest | null };

export function claimed(list: VerificationRequest[], staff: Staff, now = Date.now()): { list: VerificationRequest[]; answer: ClaimResult } {
  const v = openOf(list);
  if (!v) return { list, answer: { result: "closed", request: null } };
  const other = v.assigned && v.assigned.id !== staff.id ? v.assigned : null;
  if (other && now - Date.parse(other.at) < OWNER_LAPSE_MS) return { list, answer: { result: "taken", request: v } };
  if (v.assigned && !other) return { list, answer: { result: "yours", request: v } };
  const at = new Date(now).toISOString();
  const next = { ...v, assigned: { ...staff, at }, events: [...v.events, { at, who: `${staff.name} (${staff.id})`, what: other ? `took over from ${other.name} (${other.id})` : "took the check" }] };
  return { list: list.map((x) => (x === v ? next : x)), answer: { result: "yours", request: next } };
}

export function released(list: VerificationRequest[], staff: Staff, now = Date.now()): { list: VerificationRequest[]; answer: ClaimResult } {
  const v = openOf(list);
  if (!v) return { list, answer: { result: "closed", request: null } };
  if (v.assigned?.id !== staff.id) return { list, answer: { result: "not-yours", request: v } };
  const next = { ...v, assigned: null, events: [...v.events, { at: new Date(now).toISOString(), who: `${staff.name} (${staff.id})`, what: "released the check" }] };
  return { list: list.map((x) => (x === v ? next : x)), answer: { result: "released", request: next } };
}

// ─── storage ─────────────────────────────────────────────────────────────

const MODULE = "overland";
const parse = (value: string | undefined): VerificationRequest[] => { try { return value ? (JSON.parse(value) as VerificationRequest[]) : []; } catch { return []; } };

export async function readVerifications(jobId: string): Promise<VerificationRequest[]> {
  return parse((await prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key: `verify:${jobId}` } } }))?.value);
}

/** Changes the record only if nobody else changed it meanwhile; two staff taking it at once never both get it. */
async function change<T>(jobId: string, fn: (list: VerificationRequest[]) => { list: VerificationRequest[]; answer: T }): Promise<T> {
  const key = `verify:${jobId}`;
  for (let i = 0; i < 6; i++) {
    const row = await prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key } } });
    const before = parse(row?.value);
    const { list, answer } = fn(before);
    if (list === before) return answer;
    const value = JSON.stringify(list);
    if (row) {
      if ((await prisma.appConfig.updateMany({ where: { module: MODULE, key, value: row.value }, data: { value } })).count === 1) return answer;
    } else if (await prisma.appConfig.create({ data: { module: MODULE, key, value } }).then(() => true, () => false)) return answer;
  }
  throw new Error("The verification record is busy; try again");
}

export const openVerification = (jobId: string, kind: CheckKind, where: string, worker: string) => change(jobId, (l) => ({ list: opened(l, jobId, kind, where, worker), answer: undefined }));
export const closeVerification = (jobId: string, outcome: CheckOutcome) => change(jobId, (l) => ({ list: openOf(l) ? closed(l, outcome) : l, answer: undefined }));
export const claimVerification = (jobId: string, staff: Staff) => change(jobId, (l) => claimed(l, staff));
export const releaseVerification = (jobId: string, staff: Staff) => change(jobId, (l) => released(l, staff));
