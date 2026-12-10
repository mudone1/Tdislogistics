import type { EventRecorder } from "./recorder";
import { bufferHash, conversationKindOf, normalisedTextHash } from "./identity";
import type { Workflow } from "./types";

// The ONE place automated WhatsApp messages leave TDIS. Every reply, poll
// follow-up and scheduled report goes through here (see whatsapp.ts).
//
// Phase 0: pass-through — sends exactly as before and records the outcome.
// Phase 1 adds the pause/opt-out/duplicate checks here, which is why every
// send must route through this class rather than calling the socket.

export type OutboundPayload = { kind: "text"; text: string } | { kind: "image"; buffer: Buffer; caption?: string };

// Provider adapter: send and return the provider's message ID (if any).
export type RawSend = (chatJid: string, payload: OutboundPayload) => Promise<string | null>;

export interface SendContext {
  workflow: Workflow;
  inReplyToId?: string | null; // the inbound waMessageId this answers
}

export class WaGateway {
  private failureSeq = 0;
  // Bot-sent message IDs, so delivery receipts for messages a human sent
  // from the linked phone aren't written as bot sends.
  private recentSentIds = new Set<string>();

  constructor(
    private readonly channelId: string,
    private readonly rawSend: RawSend,
    private readonly recorder: EventRecorder,
    private readonly now: () => Date = () => new Date()
  ) {}

  async send(chatJid: string, payload: OutboundPayload, ctx: SendContext): Promise<string | null> {
    const startedAt = Date.now();
    const textHash =
      payload.kind === "text" ? normalisedTextHash(payload.text) : `img:${bufferHash(payload.buffer)}:${normalisedTextHash(payload.caption ?? "")}`;
    const base = {
      channelId: this.channelId,
      chatJid,
      conversationKind: conversationKindOf(chatJid),
      participantJid: null,
      direction: "OUT" as const,
      contentType: payload.kind === "text" ? ("TEXT" as const) : ("IMAGE" as const),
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

  // Delivery/read receipt from the provider. Ignored for messages the bot
  // didn't send (or sent before this process started — those rows stay SENT).
  onReceipt(waMessageId: string, status: "DELIVERED" | "READ" | "FAILED"): void {
    if (!this.recentSentIds.has(waMessageId)) return;
    this.recorder.setOutcome(this.channelId, waMessageId, "OUT", status, status === "FAILED" ? "provider_error_receipt" : null);
  }

  private rememberSent(id: string): void {
    this.recentSentIds.add(id);
    if (this.recentSentIds.size > 5000) {
      const oldest = this.recentSentIds.values().next().value;
      if (oldest !== undefined) this.recentSentIds.delete(oldest);
    }
  }
}
