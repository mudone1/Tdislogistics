import {
  outcomeRank,
  type ConversationSeen,
  type Direction,
  type MessageEventRow,
  type MonitoringStore,
  type OpsEventRow,
  type Outcome,
  type OutcomeUpdate,
  type ParticipantSeen,
} from "./types";

// Buffers monitoring writes in memory and flushes them in batches, so the
// message path never waits on the database. Never throws into the caller:
// a monitoring failure must not stop the bot from replying. Flushes are
// serialised, so an outcome update for a row in the middle of being
// inserted is simply applied on the next flush.

export interface RecorderOptions {
  flushIntervalMs?: number;
  maxBuffered?: number; // flush early when this many rows are waiting
  maxPending?: number; // hard cap — oldest rows dropped (and counted) if the DB is down for long
  log?: (msg: string, err?: unknown) => void;
}

const key = (channelId: string, id: string, dir: Direction) => `${channelId}|${dir}|${id}`;

export class EventRecorder {
  private messages = new Map<string, MessageEventRow>();
  private updates = new Map<string, OutcomeUpdate>();
  private conversations = new Map<string, ConversationSeen>();
  private participants = new Map<string, ParticipantSeen>();
  private opsEvents: OpsEventRow[] = [];
  private flushing: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private readonly flushIntervalMs: number;
  private readonly maxBuffered: number;
  private readonly maxPending: number;
  private readonly log: (msg: string, err?: unknown) => void;
  droppedRows = 0;

  constructor(
    private readonly store: MonitoringStore,
    opts: RecorderOptions = {}
  ) {
    this.flushIntervalMs = opts.flushIntervalMs ?? 1000;
    this.maxBuffered = opts.maxBuffered ?? 100;
    this.maxPending = opts.maxPending ?? 20_000;
    this.log = opts.log ?? ((m, e) => console.error(`[monitoring] ${m}`, e ?? ""));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.flushIntervalMs);
    this.timer.unref?.();
  }

  stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this.flush();
  }

  recordMessage(row: MessageEventRow): void {
    const k = key(row.channelId, row.waMessageId, row.direction);
    const existing = this.messages.get(k);
    if (existing) {
      // Same message recorded twice before a flush — keep the higher outcome.
      if (outcomeRank(row.outcome) > outcomeRank(existing.outcome)) Object.assign(existing, { outcome: row.outcome, outcomeReason: row.outcomeReason });
      return;
    }
    this.messages.set(k, { ...row });
    this.afterWrite();
  }

  setOutcome(channelId: string, waMessageId: string, direction: Direction, outcome: Outcome, outcomeReason: string | null = null, errorDetail: string | null = null): void {
    const k = key(channelId, waMessageId, direction);
    const buffered = this.messages.get(k);
    if (buffered) {
      if (outcomeRank(outcome) >= outcomeRank(buffered.outcome)) {
        buffered.outcome = outcome;
        buffered.outcomeReason = outcomeReason ?? buffered.outcomeReason;
        if (errorDetail) buffered.errorDetail = errorDetail;
      }
      return;
    }
    const pending = this.updates.get(k);
    if (pending && outcomeRank(pending.outcome) > outcomeRank(outcome)) return;
    this.updates.set(k, { channelId, waMessageId, direction, outcome, outcomeReason, errorDetail });
    this.afterWrite();
  }

  seenConversation(c: ConversationSeen): void {
    const k = `${c.channelId}|${c.chatJid}`;
    const prev = this.conversations.get(k);
    this.conversations.set(k, { ...c, title: c.title ?? prev?.title ?? null, phoneEnc: c.phoneEnc ?? prev?.phoneEnc ?? null });
  }

  seenParticipant(p: ParticipantSeen): void {
    const k = `${p.channelId}|${p.jid}`;
    const prev = this.participants.get(k);
    this.participants.set(k, { ...p, displayName: p.displayName ?? prev?.displayName ?? null, phoneEnc: p.phoneEnc ?? prev?.phoneEnc ?? null });
  }

  recordOpsEvent(e: OpsEventRow): void {
    this.opsEvents.push(e);
    this.afterWrite();
  }

  pendingCount(): number {
    return this.messages.size + this.updates.size + this.opsEvents.length + this.conversations.size + this.participants.size;
  }

  private afterWrite(): void {
    if (this.pendingCount() > this.maxPending) this.dropOldest();
    if (this.messages.size + this.updates.size + this.opsEvents.length >= this.maxBuffered) void this.flush();
  }

  private dropOldest(): void {
    const firstMsg = this.messages.keys().next().value;
    if (firstMsg !== undefined) this.messages.delete(firstMsg);
    else this.opsEvents.shift();
    this.droppedRows++;
  }

  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.flushOnce());
    return this.flushing;
  }

  private async flushOnce(): Promise<void> {
    if (this.pendingCount() === 0) return;
    const messages = [...this.messages.values()];
    const updates = [...this.updates.values()];
    const conversations = [...this.conversations.values()];
    const participants = [...this.participants.values()];
    const opsEvents = this.opsEvents;
    this.messages = new Map();
    this.updates = new Map();
    this.conversations = new Map();
    this.participants = new Map();
    this.opsEvents = [];

    // Each group is retried independently on the next flush if it fails,
    // so one bad batch can't block the others.
    await this.attempt("conversations", () => this.store.upsertConversations(conversations), () => conversations.forEach((c) => this.seenConversation(c)));
    await this.attempt("participants", () => this.store.upsertParticipants(participants), () => participants.forEach((p) => this.seenParticipant(p)));
    const inserted = await this.attempt("message events", () => this.store.insertMessageEvents(messages), () =>
      messages.forEach((m) => this.messages.set(key(m.channelId, m.waMessageId, m.direction), m))
    );
    if (inserted) {
      await this.attempt("outcome updates", () => this.store.applyOutcomeUpdates(updates), () =>
        updates.forEach((u) => this.updates.set(key(u.channelId, u.waMessageId, u.direction), u))
      );
    } else {
      updates.forEach((u) => this.updates.set(key(u.channelId, u.waMessageId, u.direction), u));
    }
    await this.attempt("ops events", () => this.store.insertOpsEvents(opsEvents), () => this.opsEvents.unshift(...opsEvents));
  }

  private async attempt(what: string, write: () => Promise<void>, requeue: () => void): Promise<boolean> {
    try {
      await write();
      return true;
    } catch (err) {
      this.log(`writing ${what} failed, will retry`, err);
      requeue();
      return false;
    }
  }
}
