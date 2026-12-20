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

/** The number (channel) a dashboard request is about: ?channel=, else the main number. */
export function channelFrom(req: Request): string {
  const raw = new URL(req.url).searchParams.get("channel")?.trim();
  if (!raw) return CHANNEL_ID;
  if (!/^[a-z0-9_-]{1,40}$/i.test(raw)) throw new OpsRequestError(400, "Unknown number");
  return raw;
}

/** Every WhatsApp number the bot has run on, main number first. */
export async function listChannels(): Promise<{ id: string; label: string; connectionState: string | null; lastHeartbeatAt: string | null }[]> {
  const rows = await prisma.waChannel.findMany({ orderBy: { createdAt: "asc" } });
  if (!rows.some((r) => r.id === CHANNEL_ID)) rows.unshift({ id: CHANNEL_ID, displayNumberMasked: null, connectionState: null, lastHeartbeatAt: null } as never);
  return rows
    .sort((a, b) => (a.id === CHANNEL_ID ? -1 : b.id === CHANNEL_ID ? 1 : 0))
    .map((r) => ({
      id: r.id,
      label: r.id === CHANNEL_ID ? "Main number" : r.displayNumberMasked ? `${r.id} (${r.displayNumberMasked})` : r.id,
      connectionState: r.connectionState ?? null,
      lastHeartbeatAt: r.lastHeartbeatAt?.toISOString() ?? null,
    }));
}

async function ensureControlRows(channelId = CHANNEL_ID): Promise<void> {
  await prisma.waChannel.upsert({ where: { id: channelId }, create: { id: channelId, provider: "baileys" }, update: {} });
  await prisma.waControlState.createMany({
    data: SCOPES.map((scope) => ({ channelId, scope })),
    skipDuplicates: true,
  });
}

export async function getControlStates(channelId = CHANNEL_ID): Promise<ControlStateView[]> {
  await ensureControlRows(channelId);
  const rows = await prisma.waControlState.findMany({ where: { channelId } });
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
  channelId?: string;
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
  const CHANNEL_ID = change.channelId && /^[a-z0-9_-]{1,40}$/i.test(change.channelId) ? change.channelId : DEFAULT_CHANNEL;
  await ensureControlRows(CHANNEL_ID);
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

  return (await getControlStates(CHANNEL_ID)).find((s) => s.scope === c.scope)!;
}

const DEFAULT_CHANNEL = CHANNEL_ID;

// ─── What each number does ───
// Stored as wa_control_state rows "FEATURE:<key>" with state ON / OFF; the
// bot reads them with its pause states (within ~2 s). No row: the bot's own
// server setting decides.
export const FEATURES = [
  { key: "QUOTES", label: "Quotes (Q)", description: "Flight searches: Q in groups, any message in a private chat." },
  { key: "BOOKING_DESK", label: "Booking desk (B, R, open tkt)", description: "Bookings with B, reschedules with R, ValueJet open ticket, and recording issued tickets." },
  { key: "DOCUMENTS", label: "Reading IDs, names and tickets", description: "ID cards and name lists read automatically; names from a ticket with X." },
  { key: "PAYMENT_CONFIRMATION", label: "Payment confirmation group", description: "Customer payments posted in the TDIS payment confirmation group, and the payment received sticker. Off unless switched on here." },
] as const;
export type FeatureKey = (typeof FEATURES)[number]["key"];
export interface FeatureView {
  key: FeatureKey;
  label: string;
  description: string;
  state: "ON" | "OFF" | "DEFAULT";
  changedByEmail: string | null;
  changedAt: string | null;
}

export async function getFeatures(channelId = CHANNEL_ID): Promise<FeatureView[]> {
  const rows = await prisma.waControlState.findMany({ where: { channelId, scope: { startsWith: "FEATURE:" } } });
  const by = new Map(rows.map((r) => [r.scope.slice("FEATURE:".length), r]));
  return FEATURES.map((f) => {
    const r = by.get(f.key);
    return {
      ...f,
      state: r ? (r.state === "ON" ? "ON" : "OFF") : "DEFAULT",
      changedByEmail: r?.changedByEmail ?? null,
      changedAt: r?.changedAt.toISOString() ?? null,
    };
  });
}

export async function setFeature(channelId: string, key: string, on: boolean, user: OpsUser, ip: string | null): Promise<FeatureView[]> {
  if (!FEATURES.some((f) => f.key === key)) throw new OpsRequestError(400, "Unknown job");
  if (!/^[a-z0-9_-]{1,40}$/i.test(channelId)) throw new OpsRequestError(400, "Unknown number");
  await ensureControlRows(channelId);
  const scope = `FEATURE:${key}`;
  const now = new Date();
  const state = on ? "ON" : "OFF";
  await prisma.$transaction(async (tx) => {
    await tx.waControlState.upsert({
      where: { channelId_scope: { channelId, scope } },
      create: { channelId, scope, state, changedBy: user.userId, changedByEmail: user.email, changedAt: now, version: 1 },
      update: { state, changedBy: user.userId, changedByEmail: user.email, changedAt: now, version: { increment: 1 } },
    });
    await tx.opsAuditLog.create({
      data: { actor: user.userId, email: user.email, action: on ? "FEATURE_ON" : "FEATURE_OFF", target: `${channelId}:${key}`, detail: { channelId, key, state }, ip, at: now },
    });
  });
  return getFeatures(channelId);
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
