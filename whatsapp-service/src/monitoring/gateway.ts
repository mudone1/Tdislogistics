import type { EventRecorder } from "./recorder";
import { groupPacerFromEnv, quickPacer } from "./groupPacer";
import { bufferHash, conversationKindOf, normalisedTextHash } from "./identity";
import type { Workflow } from "./types";
import type { SlipRef } from "../slipRef";
import { NoLongerWanted } from "../auctionCountdown";

// The ONE place automated WhatsApp messages leave TDIS. Every reply, poll
// follow-up and scheduled report goes through here (see whatsapp.ts).
//
// Records every outcome, and enforces pause state (Phase 1): when the
// message's workflow — or everything — is paused, nothing reaches the
// socket. Booking results are held in the outbox to be delivered after
// resume; everything else is suppressed and logged. This check lives here,
// in the backend send path, not in the dashboard: hiding a button would
// not stop a queued poll or a cron job from sending.

export type OutboundPayload = { kind: "text"; text: string } | { kind: "image"; buffer: Buffer; caption?: string } | { kind: "album"; images: Buffer[]; caption?: string } | { kind: "sticker"; buffer: Buffer; replyTo?: SlipRef; /** An animated one, asked once more after the upload, just before it goes out. */ wanted?: () => boolean } | { kind: "pdf"; buffer: Buffer; fileName: string; caption?: string } | { kind: "video"; buffer: Buffer; caption?: string };

// Provider adapter: send and return the provider's message ID (if any).
export type RawSend = (chatJid: string, payload: OutboundPayload) => Promise<string | null>;

export interface HoldItem {
  chatJid: string;
  workflow: Workflow;
  inReplyToId: string | null;
  text: string;
  priority: number;
  expiresAt: Date;
}

export interface GatewayPolicy {
  pausedBy(workflow: Workflow): string | null; // scope responsible, or null when allowed
  hold(item: HoldItem): Promise<void>;
}

// Workflows whose messages stay worth delivering after a pause, and for how
// long. A booking result (PNR / failure notice) is still useful hours later;
// a flight quote or a typing-time acknowledgement is not.
const HOLDABLE: Partial<Record<Workflow, { priority: number; ttlMs: number }>> = {
  BOOKING: { priority: 0, ttlMs: 6 * 60 * 60 * 1000 },
};

export interface SendContext {
  workflow: Workflow;
  inReplyToId?: string | null; // the inbound waMessageId this answers
  quick?: boolean; // staff groups only: about a second between messages (mail drafts)
  onTime?: boolean; // the auction countdown: no waiting behind other groups' messages, or it would be late
}

export class WaGateway {
  private failureSeq = 0;
  // Bot-sent message IDs, so delivery receipts for messages a human sent
  // from the linked phone aren't written as bot sends.
  private recentSentIds = new Map<string, number>(); // id → when (ms)

  constructor(
    private readonly channelId: string,
    private readonly rawSend: RawSend,
    private readonly recorder: EventRecorder,
    private readonly now: () => Date = () => new Date(),
    private readonly policy: GatewayPolicy | null = null
  ) {}

  // Returns the provider message ID, or null when the send was held or
  // suppressed by a pause (callers treat that like a send — no error reply).
  async send(chatJid: string, payload: OutboundPayload, ctx: SendContext): Promise<string | null> {
    const pausedBy = this.policy?.pausedBy(ctx.workflow) ?? null;
    if (pausedBy) {
      await this.withhold(chatJid, payload, ctx, pausedBy);
      return null;
    }
    if (!ctx.onTime) await this.humanPause(chatJid, ctx.quick);
    return this.deliver(chatJid, payload, ctx);
  }

  // Messages to groups go out one at a time, 5-10s apart, after a short 2-6s
  // pause when the number has been quiet (see groupPacer.ts). Private chats
  // and the outbox releaser (already paced) don't wait. Off in tests.
  // The staff control room needs no pause: it's TDIS's own group, and every
  // second there holds up a booking (TDIS, 2026-12-15).
  private noPause: (chatJid: string) => boolean = () => false;
  setNoPause(test: (chatJid: string) => boolean): void {
    this.noPause = test;
  }

  private pacer = groupPacerFromEnv();
  private quick = quickPacer();
  private async humanPause(chatJid: string, quick = false): Promise<void> {
    if (!chatJid.endsWith("@g.us") || process.env.VITEST || process.env.NODE_ENV === "test") return;
    if (this.noPause(chatJid)) return;
    if (quick) return this.quick.wait();
    const startedAt = Date.now();
    await this.pacer.wait();
    const waited = Date.now() - startedAt;
    if (waited > 30_000) console.log(`[gateway] group reply waited ${Math.round(waited / 1000)}s in the queue (${this.pacer.queued} still waiting)`);
  }

  // Sends without the pause check — only for the outbox releaser, which
  // has already checked the pause state for the held item's workflow.
  async deliver(chatJid: string, payload: OutboundPayload, ctx: SendContext): Promise<string | null> {
    const startedAt = Date.now();
    const textHash =
      payload.kind === "text"
        ? normalisedTextHash(payload.text)
        : payload.kind === "sticker"
          ? `sticker:${bufferHash(payload.buffer)}`
          : `img:${bufferHash(payload.kind === "album" ? Buffer.concat(payload.images) : payload.buffer)}:${normalisedTextHash(payload.caption ?? "")}`;
    const base = {
      channelId: this.channelId,
      chatJid,
      conversationKind: conversationKindOf(chatJid),
      participantJid: null,
      direction: "OUT" as const,
      contentType: payload.kind === "text" ? ("TEXT" as const) : payload.kind === "sticker" ? ("STICKER" as const) : payload.kind === "pdf" ? ("DOCUMENT" as const) : payload.kind === "video" ? ("VIDEO" as const) : ("IMAGE" as const),
      workflow: ctx.workflow,
      inReplyToId: ctx.inReplyToId ?? null,
      isAutomated: true,
      textHash,
      outcomeReason: null,
    };

    let messageId: string | null;
    try {
      messageId = await this.rawSend(chatJid, payload);
    } catch (err) {
      if (err instanceof NoLongerWanted) throw err; // left out on purpose, not a failure
      const detail = err instanceof Error ? err.message : String(err);
      this.recorder.recordMessage({
        ...base,
        waMessageId: `failed:${startedAt}:${++this.failureSeq}`,
        outcome: "FAILED",
        errorDetail: detail.slice(0, 500),
        latencyMs: Date.now() - startedAt,
        occurredAt: this.now(),
      });
      this.recorder.recordOpsEvent({
        channelId: this.channelId,
        type: "SEND_FAILED",
        severity: "ERROR",
        chatJid,
        waMessageId: ctx.inReplyToId ?? null,
        workflow: ctx.workflow,
        detail: { error: detail.slice(0, 500) },
        occurredAt: this.now(),
      });
      throw err; // callers keep their existing error handling
    }

    const id = messageId ?? `unknown:${startedAt}:${++this.failureSeq}`;
    this.rememberSent(id);
    this.recorder.recordMessage({
      ...base,
      waMessageId: id,
      outcome: "SENT",
      errorDetail: null,
      latencyMs: Date.now() - startedAt,
      occurredAt: this.now(),
    });
    if (ctx.inReplyToId) this.recorder.setOutcome(this.channelId, ctx.inReplyToId, "IN", "ANSWERED");
    return messageId;
  }

  private async withhold(chatJid: string, payload: OutboundPayload, ctx: SendContext, pausedBy: string): Promise<void> {
    const holdRule = HOLDABLE[ctx.workflow];
    // A booking confirmation screenshot is sent as an image whose caption
    // carries the PNR; images aren't stored, so the caption is held as text.
    const text = payload.kind === "text" ? payload.text : payload.kind === "image" || payload.kind === "album" || payload.kind === "pdf" || payload.kind === "video" ? payload.caption ?? "" : "";
    let held = false;
    if (holdRule && text.trim() && this.policy) {
      try {
        await this.policy.hold({
          chatJid,
          workflow: ctx.workflow,
          inReplyToId: ctx.inReplyToId ?? null,
          text,
          priority: holdRule.priority,
          expiresAt: new Date(this.now().getTime() + holdRule.ttlMs),
        });
        held = true;
      } catch (err) {
        console.error("[gateway] could not hold message in outbox:", err);
      }
    }
    this.recorder.recordOpsEvent({
      channelId: this.channelId,
      type: held ? "SEND_HELD_PAUSED" : "SEND_SUPPRESSED_PAUSED",
      severity: "INFO",
      chatJid,
      waMessageId: ctx.inReplyToId ?? null,
      workflow: ctx.workflow,
      detail: { pausedBy, contentType: payload.kind },
      occurredAt: this.now(),
    });
    if (ctx.inReplyToId) this.recorder.setOutcome(this.channelId, ctx.inReplyToId, "IN", "DEFERRED", `paused_${pausedBy.toLowerCase()}`);
  }

  // Delivery/read receipt from the provider. Ignored for messages the bot
  // didn't send (or sent before this process started — those rows stay SENT).
  onReceipt(waMessageId: string, status: "DELIVERED" | "READ" | "FAILED"): void {
    if (!this.recentSentIds.has(waMessageId)) return;
    this.recorder.setOutcome(this.channelId, waMessageId, "OUT", status, status === "FAILED" ? "provider_error_receipt" : null);
  }

  sentRecentlyAt(id: string): number | null {
    return this.recentSentIds.get(id) ?? null;
  }

  private rememberSent(id: string): void {
    this.recentSentIds.set(id, this.now().getTime());
    if (this.recentSentIds.size > 5000) {
      const oldest = this.recentSentIds.keys().next().value;
      if (oldest !== undefined) this.recentSentIds.delete(oldest);
    }
  }
}
