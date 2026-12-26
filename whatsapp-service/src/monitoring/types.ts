// Provider-neutral monitoring types. Nothing in here knows about Baileys —
// a future WhatsApp Cloud API channel produces the same events. See
// docs/whatsapp-monitoring/ARCHITECTURE.md.

export type Direction = "IN" | "OUT";
export type ConversationKind = "PERSONAL" | "GROUP";
export type ContentType = "TEXT" | "IMAGE" | "DOCUMENT" | "AUDIO" | "VIDEO" | "STICKER" | "OTHER";
export type Workflow = "FLIGHT_SEARCH" | "BOOKING" | "OCR" | "BALANCE" | "DEPOSIT" | "REPORTS" | "HELP" | "GENERAL";

export type InboundOutcome = "RECEIVED" | "IGNORED" | "FILTERED" | "DEFERRED" | "ANSWERED" | "FAILED";
export type OutboundOutcome = "SENT" | "DELIVERED" | "READ" | "FAILED";
export type Outcome = InboundOutcome | OutboundOutcome;

// Outcomes only ever move "up" this ranking, so late or out-of-order
// updates (a receipt arriving after a read receipt, a generic "answered"
// after a specific "failed") can never downgrade a row.
const RANK: Record<Outcome, number> = {
  RECEIVED: 0,
  DEFERRED: 1,
  IGNORED: 2,
  FILTERED: 2,
  ANSWERED: 3,
  FAILED: 4, // IN: the bot tried and failed — an apology reply doesn't make it "answered"
  SENT: 0,
  DELIVERED: 1,
  READ: 2,
};

export function outcomeRank(o: Outcome): number {
  return RANK[o];
}

export function outcomesBelow(o: Outcome, direction: Direction): Outcome[] {
  const pool: Outcome[] =
    direction === "IN"
      ? ["RECEIVED", "DEFERRED", "IGNORED", "FILTERED", "ANSWERED", "FAILED"]
      : ["SENT", "DELIVERED", "READ"]; // OUT FAILED is terminal and set only at send time
  return pool.filter((p) => RANK[p] < RANK[o]);
}

export interface MessageEventRow {
  channelId: string;
  chatJid: string;
  conversationKind: ConversationKind;
  participantJid: string | null;
  waMessageId: string;
  direction: Direction;
  contentType: ContentType;
  workflow: Workflow | null;
  outcome: Outcome;
  outcomeReason: string | null;
  inReplyToId: string | null;
  isAutomated: boolean;
  textHash: string | null;
  errorDetail: string | null;
  latencyMs: number | null;
  occurredAt: Date;
}

export interface OutcomeUpdate {
  channelId: string;
  waMessageId: string;
  direction: Direction;
  outcome: Outcome;
  outcomeReason: string | null;
  errorDetail?: string | null;
}

export interface ConversationSeen {
  channelId: string;
  chatJid: string;
  kind: ConversationKind;
  title: string | null;
  phoneEnc: string | null;
  phoneMasked: string | null;
  seenAt: Date;
}

export interface ParticipantSeen {
  channelId: string;
  jid: string;
  displayName: string | null;
  phoneEnc: string | null;
  phoneMasked: string | null;
  seenAt: Date;
}

export type OpsEventSeverity = "INFO" | "WARN" | "ERROR";

export interface OpsEventRow {
  channelId: string;
  type: string;
  severity: OpsEventSeverity;
  chatJid: string | null;
  waMessageId: string | null;
  workflow: Workflow | null;
  detail: Record<string, unknown> | null;
  occurredAt: Date;
}

// Persistence port. PrismaMonitoringStore is the real one; tests use an
// in-memory fake. Every method must be idempotent.
export interface MonitoringStore {
  ensureChannel(channelId: string, provider: string): Promise<void>;
  insertMessageEvents(rows: MessageEventRow[]): Promise<void>; // skip duplicates on (channelId, waMessageId, direction)
  applyOutcomeUpdates(updates: OutcomeUpdate[]): Promise<void>; // only upgrades, see outcomesBelow
  upsertConversations(rows: ConversationSeen[]): Promise<void>;
  upsertParticipants(rows: ParticipantSeen[]): Promise<void>;
  insertOpsEvents(rows: OpsEventRow[]): Promise<void>;
  hasInboundEvent(channelId: string, waMessageId: string): Promise<boolean>;
  /** When the bot sent that message in that chat; null when it didn't. */
  sentEventAt(channelId: string, chatJid: string, waMessageId: string): Promise<Date | null>;
}
