import { Prisma } from "@prisma/client";
import { prisma } from "../airline-connectors/storage/prismaClient";
import type { OpsUser } from "./auth/opsAuth";

// Pause/resume control plane for the WhatsApp bot (main-app side). The bot
// (whatsapp-service) reads wa_control_state every ~2s and enforces it in
// its send gateway; this module is the only writer.

export const CHANNEL_ID = process.env.WA_CHANNEL_ID || "primary";

export const WORKFLOWS = ["FLIGHT_SEARCH", "BOOKING", "OCR", "BALANCE", "DEPOSIT", "REPORTS", "HELP", "GENERAL"] as const;
export type Workflow = (typeof WORKFLOWS)[number];
export type ControlScope = "GLOBAL" | Workflow;
export const SCOPES: ControlScope[] = ["GLOBAL", ...WORKFLOWS];

export const SCOPE_LABELS: Record<ControlScope, { label: string; description: string }> = {
  GLOBAL: { label: "All automated WhatsApp operations", description: "Every automated reply, follow-up and scheduled message." },
  FLIGHT_SEARCH: { label: "Flight search", description: "Fare searches and quotes requested over WhatsApp." },
  BOOKING: { label: "Booking automation", description: "Book-on-Hold requests and their PNR follow-ups. Results produced while paused are held and sent after resume." },
  OCR: { label: "Document & image reading", description: "Passport/ID and ticket extraction from images." },
  BALANCE: { label: "Balance updates", description: "Hourly balance broadcast (including its forced airline sync) and on-request balance updates." },
  DEPOSIT: { label: "Deposit tracking", description: "Payment screenshot checks and credited/not-credited tagging." },
  REPORTS: { label: "Automated reports", description: "Daily deposit report posted to the team groups." },
  HELP: { label: "Help Center", description: "/inst menu navigation." },
  GENERAL: { label: "General assistant replies", description: "Everything else the assistant answers." },
};

export type ControlStateValue = "RUNNING" | "PAUSED_MANUAL" | "SUSPENDED_AUTO";

export interface ControlStateView {
  scope: ControlScope;
  state: ControlStateValue;
  reason: string | null;
  changedBy: string;
  changedByEmail: string | null;
  changedAt: string;
  version: number;
}

export class OpsRequestError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 503,
    message: string,
    public readonly code?: string
  ) {
    super(message);
  }
}

// The monitoring tables don't exist until the migration is applied. Code
// on existing paths (the booking guard) must keep working in that window.
export function isMissingTableError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code === "P2021" || err.code === "P2022") return true;
  // Raw queries report Postgres codes: undefined_table / undefined_column.
  const pg = (err.meta as { code?: string } | undefined)?.code;
  return err.code === "P2010" && (pg === "42P01" || pg === "42703");
}

async function ensureControlRows(): Promise<void> {
  await prisma.waChannel.upsert({ where: { id: CHANNEL_ID }, create: { id: CHANNEL_ID, provider: "baileys" }, update: {} });
  await prisma.waControlState.createMany({
    data: SCOPES.map((scope) => ({ channelId: CHANNEL_ID, scope })),
    skipDuplicates: true,
  });
}

export async function getControlStates(): Promise<ControlStateView[]> {
  await ensureControlRows();
  const rows = await prisma.waControlState.findMany({ where: { channelId: CHANNEL_ID } });
  const byScope = new Map(rows.map((r) => [r.scope, r]));
  return SCOPES.map((scope) => {
    const r = byScope.get(scope)!;
    return {
      scope,
      state: r.state as ControlStateValue,
      reason: r.reason,
      changedBy: r.changedBy,
      changedByEmail: r.changedByEmail,
      changedAt: r.changedAt.toISOString(),
      version: r.version,
    };
  });
}

export interface ControlChange {
  scope: string;
  action: string;
  reason: string;
  expectedVersion: number;
}

export function validateControlChange(input: Partial<ControlChange>): ControlChange & { scope: ControlScope; action: "PAUSE" | "RESUME" } {
  if (!input.scope || !SCOPES.includes(input.scope as ControlScope)) throw new OpsRequestError(400, "Unknown scope");
  if (input.action !== "PAUSE" && input.action !== "RESUME") throw new OpsRequestError(400, "action must be PAUSE or RESUME");
  const reason = (input.reason ?? "").trim();
  if (reason.length < 5) throw new OpsRequestError(400, "A reason of at least 5 characters is required");
  if (reason.length > 500) throw new OpsRequestError(400, "Reason is too long (max 500 characters)");
  if (!Number.isInteger(input.expectedVersion)) throw new OpsRequestError(400, "expectedVersion is required");
  return { scope: input.scope as ControlScope, action: input.action, reason, expectedVersion: input.expectedVersion! };
}

// Atomic: the state only changes if nobody else changed it since the admin
// loaded the page (version check), and the audit row is written in the
// same transaction — a change without an audit record can't happen.
export async function changeControlState(change: ControlChange, user: OpsUser, ip: string | null): Promise<ControlStateView> {
  const c = validateControlChange(change);
  await ensureControlRows();
  const now = new Date();
  const nextState: ControlStateValue = c.action === "PAUSE" ? "PAUSED_MANUAL" : "RUNNING";

  await prisma.$transaction(async (tx) => {
    const current = await tx.waControlState.findUnique({ where: { channelId_scope: { channelId: CHANNEL_ID, scope: c.scope } } });
    if (!current) throw new OpsRequestError(409, "Control state not found");
    if (current.version !== c.expectedVersion) {
      throw new OpsRequestError(409, "Someone else changed this control a moment ago. Reload and check before trying again.", "VERSION_CONFLICT");
    }
    if (c.action === "PAUSE" && current.state !== "RUNNING") throw new OpsRequestError(409, "Already paused", "NO_CHANGE");
    if (c.action === "RESUME" && current.state === "RUNNING") throw new OpsRequestError(409, "Already running", "NO_CHANGE");

    const updated = await tx.waControlState.updateMany({
      where: { channelId: CHANNEL_ID, scope: c.scope, version: c.expectedVersion },
      data: {
        state: nextState,
        reason: c.reason,
        changedBy: user.userId,
        changedByEmail: user.email,
        changedAt: now,
        version: { increment: 1 },
        ...(c.action === "RESUME" ? { incidentId: null } : {}),
      },
    });
    if (updated.count !== 1) throw new OpsRequestError(409, "Someone else changed this control a moment ago. Reload and try again.", "VERSION_CONFLICT");

    await tx.opsAuditLog.create({
      data: {
        actor: user.userId,
        email: user.email,
        action: c.action === "PAUSE" ? "CONTROL_PAUSE" : "CONTROL_RESUME",
        target: c.scope,
        detail: { from: current.state, to: nextState, reason: c.reason, version: c.expectedVersion + 1 },
        ip,
        at: now,
      },
    });
    await tx.waOpsEvent.create({
      data: {
        channelId: CHANNEL_ID,
        type: c.action === "PAUSE" ? "CONTROL_PAUSED" : "CONTROL_RESUMED",
        severity: c.action === "PAUSE" ? "WARN" : "INFO",
        workflow: c.scope === "GLOBAL" ? null : c.scope,
        detail: { scope: c.scope, from: current.state, to: nextState, reason: c.reason, by: user.email ?? user.userId },
        occurredAt: now,
      },
    });
  });

  return (await getControlStates()).find((s) => s.scope === c.scope)!;
}

// Used by existing code paths in the main app (booking creation) as a
// backstop for the bot's own checks. Cached briefly; a missing table (the
// migration not yet applied) means "not paused" so existing behaviour is
// unaffected until monitoring is switched on.
let cache: { at: number; paused: Set<string> } | null = null;
export async function isWhatsAppWorkflowPaused(workflow: Workflow): Promise<boolean> {
  if (!cache || Date.now() - cache.at > 2000) {
    try {
      const rows = await prisma.waControlState.findMany({ where: { channelId: CHANNEL_ID, state: { not: "RUNNING" } }, select: { scope: true } });
      cache = { at: Date.now(), paused: new Set(rows.map((r) => r.scope)) };
    } catch (err) {
      if (isMissingTableError(err)) return false;
      throw err;
    }
  }
  return cache.paused.has("GLOBAL") || cache.paused.has(workflow);
}
