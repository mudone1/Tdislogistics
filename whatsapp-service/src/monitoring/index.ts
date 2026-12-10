import { EventRecorder } from "./recorder";
import { WaGateway, type RawSend } from "./gateway";
import { conversationKindOf, encryptPii, maskPhone, phoneOf } from "./identity";
import type { ContentType, MonitoringStore, OpsEventSeverity, Outcome, Workflow } from "./types";

// Wiring for the monitoring layer. whatsapp.ts calls into this; nothing
// here imports Baileys. If DATABASE_URL isn't configured the bot runs
// exactly as before with monitoring disabled (a warning is logged once).

export const CHANNEL_ID = process.env.WA_CHANNEL_ID || "primary";
const DATA_KEY = process.env.OPS_DATA_KEY;
const DB_DEDUP_TIMEOUT_MS = 300;

class NoopStore implements MonitoringStore {
  async ensureChannel() {}
  async insertMessageEvents() {}
  async applyOutcomeUpdates() {}
  async upsertConversations() {}
  async upsertParticipants() {}
  async insertOpsEvents() {}
  async hasInboundEvent() {
    return false;
  }
}

function createStore(): MonitoringStore {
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
    return new PrismaMonitoringStore(new PrismaClient({ log: ["error"] }));
  } catch (err) {
    console.error("[monitoring] could not initialise the database client — monitoring disabled:", err);
    return new NoopStore();
  }
}

const store = createStore();
export const recorder = new EventRecorder(store);
recorder.start();
store.ensureChannel(CHANNEL_ID, "baileys").catch((err) => console.error("[monitoring] ensureChannel failed:", err));

// One gateway for the life of the process; each (re)connect swaps in the
// new socket's send function, so the gateway's sent-ID memory (used to
// match delivery receipts) survives reconnects.
let currentSend: RawSend | null = null;
export const gateway = new WaGateway(
  CHANNEL_ID,
  (jid, payload) => (currentSend ? currentSend(jid, payload) : Promise.reject(new Error("WhatsApp socket not connected"))),
  recorder
);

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
}

export function recordInbound(info: InboundInfo): void {
  const now = new Date();
  const kind = conversationKindOf(info.chatJid);
  const occurredAt = info.timestampSec ? new Date(info.timestampSec * 1000) : now;
  const personPhone = info.participantJid ? phoneOf(info.participantJid) : null;
  const chatPhone = kind === "PERSONAL" ? phoneOf(info.chatJid) : null;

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
