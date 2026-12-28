import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { EventRecorder } from "./recorder";
import { WaGateway, type RawSend } from "./gateway";
import { ControlState, type ControlRow } from "./control";
import { ReplyTemplates } from "./templates";
import { OutboxReleaser, type OutboxStore } from "./outbox";
import { conversationKindOf, encryptPii, maskPhone, phoneFrom } from "./identity";
import { AUTO_PROTECT_SCOPE, RiskMonitor } from "./risk";
import { feedbackIn } from "../../../src/modules/whatsapp-ops/risk/detectors";
import { pooledDatasource } from "../../../src/modules/airline-connectors/storage/databaseUrl";
import { extractionRow, type ExtractionReport, type ExtractionRow } from "./extraction";
import type { ContentType, MonitoringStore, OpsEventSeverity, Outcome, Workflow } from "./types";

type FullStore = MonitoringStore &
  OutboxStore & {
    loadControlStates(channelId: string): Promise<ControlRow[]>;
    setOptedOut(channelId: string, chatJid: string, at: Date): Promise<void>;
    heartbeat(channelId: string, connectionState: string, processStartedAt: Date): Promise<void>;
    insertExtraction(row: ExtractionRow): Promise<void>;
    loadReplyTemplates(channelId: string): Promise<{ key: string; text: string }[]>;
  };

// Wiring for the monitoring layer. whatsapp.ts calls into this; nothing
// here imports Baileys. If DATABASE_URL isn't configured the bot runs
// exactly as before with monitoring disabled (a warning is logged once).

export const CHANNEL_ID = process.env.WA_CHANNEL_ID || "primary";
const DATA_KEY = process.env.OPS_DATA_KEY;
const DB_DEDUP_TIMEOUT_MS = 300;

class NoopStore implements FullStore {
  async heartbeat() {}
  async setOptedOut() {}
  async insertExtraction() {}
  async loadReplyTemplates() {
    return [];
  }
  async loadControlStates() {
    return [];
  }
  async holdOutbox() {
    throw new Error("monitoring database not configured");
  }
  async claimNextOutbox() {
    return null;
  }
  async finishOutbox() {}
  async failInterruptedOutbox() {
    return 0;
  }
  async ensureChannel() {}
  async insertMessageEvents() {}
  async applyOutcomeUpdates() {}
  async upsertConversations() {}
  async upsertParticipants() {}
  async insertOpsEvents() {}
  async sentEventAt() {
    return null;
  }
  async hasInboundEvent() {
    return false;
  }
}

const IS_TEST = process.env.NODE_ENV === "test" || !!process.env.JEST_WORKER_ID || !!process.env.VITEST;

let riskDb: PrismaClient | null = null;

function createStore(): FullStore {
  // Tests never touch the monitoring database: the root jest setup (next/jest)
  // loads .env, so DATABASE_URL would otherwise point a test run at production.
  if (IS_TEST) {
    return new NoopStore();
  }
  if (!process.env.DATABASE_URL) {
    console.warn("[monitoring] DATABASE_URL not set — WhatsApp monitoring is disabled (the bot itself is unaffected).");
    return new NoopStore();
  }
  try {
    // Loaded lazily so a missing generated client can't stop the bot starting.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaMonitoringStore } = require("./prismaStore") as typeof import("./prismaStore");
    const db = new PrismaClient({ ...pooledDatasource(), log: ["error"] });
    riskDb = db;
    return new PrismaMonitoringStore(db);
  } catch (err) {
    console.error("[monitoring] could not initialise the database client — monitoring disabled:", err);
    return new NoopStore();
  }
}

const store = createStore();
export const recorder = new EventRecorder(store);
recorder.start();
store.ensureChannel(CHANNEL_ID, "baileys").catch((err) => console.error("[monitoring] ensureChannel failed:", err));

// Process start + a heartbeat every minute, so the dashboard can tell "the
// bot process is down" apart from "WhatsApp disconnected".
const PROCESS_STARTED_AT = new Date();
let connectionState: "CONNECTING" | "OPEN" | "CLOSED" = "CONNECTING";
export function setConnectionState(state: typeof connectionState): void {
  connectionState = state;
}
const beat = () =>
  store.heartbeat(CHANNEL_ID, connectionState, PROCESS_STARTED_AT).catch((err) => console.error("[monitoring] heartbeat failed:", err instanceof Error ? err.message : err));
setTimeout(beat, 5_000).unref?.();
setInterval(beat, 60_000).unref?.();

// Pause/resume state. Mirrored to a file next to the WhatsApp session
// (AUTH_DIR is already on a persistent volume in production) so a restart
// with the database unreachable still comes up paused.
const CONTROL_FILE = IS_TEST ? null : process.env.CONTROL_STATE_FILE || join(process.env.AUTH_DIR || "auth_info", "tdis-control-state.json");
export const control = new ControlState(() => store.loadControlStates(CHANNEL_ID), CONTROL_FILE);
control.onChange((prev, next) => {
  for (const [scope, row] of next) {
    const before = prev.get(scope);
    if (before?.state === row.state) continue;
    console.log(`[control] ${scope}: ${before?.state ?? "RUNNING"} -> ${row.state}${row.reason ? ` (${row.reason})` : ""}`);
    opsEvent("CONTROL_STATE_APPLIED", row.state === "RUNNING" ? "INFO" : "WARN", {
      detail: { scope, from: before?.state ?? "RUNNING", to: row.state, version: row.version, reason: row.reason },
    });
  }
});
control.start();
const riskClient = riskDb as PrismaClient | null;
if (riskClient) new RiskMonitor(riskClient, CHANNEL_ID, () => control.autoProtect(AUTO_PROTECT_SCOPE)).start();

// Reply templates edited in the dashboard's Settings page (defaults otherwise).
const TEMPLATES_FILE = IS_TEST ? null : process.env.TEMPLATES_FILE || join(process.env.AUTH_DIR || "auth_info", "tdis-reply-templates.json");
// Shared by every number: wording edited once applies to all of them.
const replies = new ReplyTemplates(() => store.loadReplyTemplates("primary"), TEMPLATES_FILE);
replies.start();
/** The wording for one fixed bot message, with {placeholders} filled in. */
export function replyText(key: string, vars?: Record<string, string | number | null | undefined>): string {
  return replies.text(key, vars);
}
opsEvent("SERVICE_STARTED", "INFO", { detail: { pid: process.pid } });

/** Whether this number does one job (Quotes, Booking desk, Documents), from the dashboard. */
export function featureOn(key: "QUOTES" | "BOOKING_DESK" | "DOCUMENTS" | "PAYMENT_CONFIRMATION", fallback = true): boolean {
  return control.featureOn(key, fallback);
}

export function isPaused(workflow?: Workflow | null): boolean {
  return control.isPaused(workflow);
}

// One gateway for the life of the process; each (re)connect swaps in the
// new socket's send function, so the gateway's sent-ID memory (used to
// match delivery receipts) survives reconnects.
let currentSend: RawSend | null = null;
export const gateway = new WaGateway(
  CHANNEL_ID,
  (jid, payload) => (currentSend ? currentSend(jid, payload) : Promise.reject(new Error("WhatsApp socket not connected"))),
  recorder,
  () => new Date(),
  {
    pausedBy: (workflow) => control.pausedBy(workflow),
    hold: (item) =>
      store.holdOutbox(
        CHANNEL_ID,
        item,
        createHash("sha256").update([item.chatJid, item.workflow, item.inReplyToId ?? "", item.text.trim()].join("|")).digest("hex")
      ),
  }
);

// Released only after resume, one message every 10 seconds at most.
export const outboxReleaser = new OutboxReleaser(CHANNEL_ID, store, gateway, control);
outboxReleaser.start();

export function bindSocketSend(rawSend: RawSend): void {
  currentSend = rawSend;
}

export interface InboundInfo {
  chatJid: string;
  participantJid: string | null; // group: key.participant; personal: the chat itself
  waMessageId: string;
  pushName: string | null;
  contentType: ContentType;
  workflow?: Workflow | null;
  timestampSec?: number | null;
  // Phone-number JIDs Baileys sends alongside a hidden LID (key.senderPn /
  // key.participantPn); used only when the main JID carries no number.
  chatPhoneJid?: string | null;
  participantPhoneJid?: string | null;
}

export function recordInbound(info: InboundInfo): void {
  const now = new Date();
  const kind = conversationKindOf(info.chatJid);
  const occurredAt = info.timestampSec ? new Date(info.timestampSec * 1000) : now;
  const personPhone = info.participantJid ? phoneFrom(info.participantJid, info.participantPhoneJid) : null;
  const chatPhone = kind === "PERSONAL" ? phoneFrom(info.chatJid, info.chatPhoneJid) : null;

  recorder.seenConversation({
    channelId: CHANNEL_ID,
    chatJid: info.chatJid,
    kind,
    title: kind === "PERSONAL" ? info.pushName : null,
    phoneEnc: encryptPii(chatPhone, DATA_KEY),
    phoneMasked: maskPhone(chatPhone),
    seenAt: now,
  });
  if (info.participantJid) {
    recorder.seenParticipant({
      channelId: CHANNEL_ID,
      jid: info.participantJid,
      displayName: info.pushName,
      phoneEnc: encryptPii(personPhone, DATA_KEY),
      phoneMasked: maskPhone(personPhone),
      seenAt: now,
    });
  }
  recorder.recordMessage({
    channelId: CHANNEL_ID,
    chatJid: info.chatJid,
    conversationKind: kind,
    participantJid: info.participantJid,
    waMessageId: info.waMessageId,
    direction: "IN",
    contentType: info.contentType,
    workflow: info.workflow ?? null,
    outcome: "RECEIVED",
    outcomeReason: null,
    inReplyToId: null,
    isAutomated: false,
    textHash: null,
    errorDetail: null,
    latencyMs: null,
    occurredAt,
  });
}

/** "STOP" or a complaint: only that it happened is recorded, not the words. */
export function noteFeedback(chatJid: string, waMessageId: string | null, text: string, at: Date = new Date()): void {
  const kind = feedbackIn(text, chatJid.endsWith("@g.us"));
  if (!kind) return;
  opsEvent(`FEEDBACK_${kind}`, "WARN", { chatJid, waMessageId });
  // After the next flush, so the chat's row exists even on its first message.
  if (kind === "OPT_OUT")
    setTimeout(() => void store.setOptedOut(CHANNEL_ID, chatJid, at).catch((err) => console.error("[monitoring] noting an opt-out failed:", err instanceof Error ? err.message : err)), 5_000).unref?.();
}

// Group subjects (names) for the dashboard, looked up once per group and
// refreshed every 6 hours; never blocks message handling.
const groupTitleFetchedAt = new Map<string, number>();
export function noteGroupTitle(chatJid: string, fetchSubject: () => Promise<string | null | undefined>): void {
  const last = groupTitleFetchedAt.get(chatJid);
  if (last && Date.now() - last < 6 * 3600_000) return;
  groupTitleFetchedAt.set(chatJid, Date.now());
  fetchSubject()
    .then((title) => {
      if (title) setGroupTitle(chatJid, title);
    })
    .catch(() => groupTitleFetchedAt.delete(chatJid));
}

export function setGroupTitle(chatJid: string, title: string): void {
  recorder.seenConversation({ channelId: CHANNEL_ID, chatJid, kind: "GROUP", title, phoneEnc: null, phoneMasked: null, seenAt: new Date() });
}

// One document read (Phase 3). Written straight away (low volume), retried
// once; a failure is logged and never affects the reply to the customer.
export function recordExtraction(report: ExtractionReport, ctx: { chatJid: string; waMessageId: string | null; commanded: boolean }): void {
  const row = extractionRow(report, {
    channelId: CHANNEL_ID,
    chatJid: ctx.chatJid,
    conversationKind: conversationKindOf(ctx.chatJid),
    waMessageId: ctx.waMessageId,
    commanded: ctx.commanded,
    encrypt: (s) => encryptPii(s, DATA_KEY),
  });
  const write = () => store.insertExtraction(row);
  write().catch(() =>
    setTimeout(
      () => void write().catch((err) => console.error("[monitoring] recording an extraction failed:", err instanceof Error ? err.message : err)),
      5_000
    ).unref?.()
  );
}

export function markInbound(waMessageId: string | null | undefined, outcome: Outcome, reason: string | null = null, errorDetail: string | null = null): void {
  if (!waMessageId) return;
  recorder.setOutcome(CHANNEL_ID, waMessageId, "IN", outcome, reason, errorDetail);
}

export function opsEvent(type: string, severity: OpsEventSeverity, fields: { chatJid?: string | null; waMessageId?: string | null; workflow?: Workflow | null; detail?: Record<string, unknown> | null } = {}): void {
  recorder.recordOpsEvent({
    channelId: CHANNEL_ID,
    type,
    severity,
    chatJid: fields.chatJid ?? null,
    waMessageId: fields.waMessageId ?? null,
    workflow: fields.workflow ?? null,
    detail: fields.detail ?? null,
    occurredAt: new Date(),
  });
}

/** True when this number's bot sent that message (kept in the database, so it survives a restart). */
export async function sentByBot(chatJid: string, waMessageId: string): Promise<boolean> {
  return (await sentAt(chatJid, waMessageId)) !== null;
}

/** When this number's bot sent that message (ms); null when it didn't. */
export async function sentAt(chatJid: string, waMessageId: string): Promise<number | null> {
  return gateway.sentRecentlyAt(waMessageId) ?? (await store.sentEventAt(CHANNEL_ID, chatJid, waMessageId))?.getTime() ?? null;
}

// Restart-safe duplicate check: the in-memory set in whatsapp.ts catches
// redeliveries within one process; this catches the ones that arrive right
// after a restart, when that set is empty. Bounded by a short timeout and
// fails open (treated as new) so a slow database can't stall replies.
export async function seenInboundBefore(waMessageId: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), DB_DEDUP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([store.hasInboundEvent(CHANNEL_ID, waMessageId).catch(() => false), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type { Workflow } from "./types";
export type { ExtractionReport } from "./extraction";
