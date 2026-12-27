import type { ControlState } from "./control";
import { PAUSABLE_WORKFLOWS } from "./control";
import type { WaGateway, HoldItem } from "./gateway";
import type { Workflow } from "./types";

// Held messages (booking results produced while paused) are released
// gradually once their workflow is running again — never all at once.
// Phase 5 extends this with full revalidation (opt-outs, booking status,
// duplicate checks against what was sent meanwhile).

export interface OutboxItem {
  id: string;
  chatJid: string;
  workflow: Workflow;
  inReplyToId: string | null;
  text: string;
  image?: Buffer; // a staff update with a picture: the text is its caption
  pdf?: { buffer: Buffer; fileName: string }; // a staff guide: the text is its caption
  partnerNews?: boolean; // a write-up for the partner groups: staff are asked first (partnerNews.ts)
  expiresAt: Date | null;
}

export interface OutboxStore {
  holdOutbox(channelId: string, item: HoldItem, dedupeKey: string): Promise<void>;
  // Discards expired HELD items, then atomically claims the next eligible
  // one (HELD -> SENDING) whose workflow isn't paused. Null when none.
  claimNextOutbox(channelId: string, pausedWorkflows: Workflow[], now: Date): Promise<OutboxItem | null>;
  finishOutbox(id: string, status: "SENT" | "FAILED" | "DISCARDED_EXPIRED", reason: string | null): Promise<void>;
  // Items left SENDING by a crash are marked FAILED rather than retried: a
  // second copy of a booking message is worse than a missing one staff can see.
  failInterruptedOutbox(channelId: string, olderThan: Date): Promise<number>;
}

export class OutboxReleaser {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly channelId: string,
    private readonly store: OutboxStore,
    private readonly gateway: WaGateway,
    private readonly control: ControlState,
    private readonly intervalMs = 10_000, // ≤ 6 messages a minute
    private readonly now: () => Date = () => new Date()
  ) {}

  /** Takes a partner write-up instead of sending it as an ordinary message. */
  onPartnerNews: ((chatJid: string, text: string) => Promise<void>) | null = null;

  start(): void {
    if (this.timer) return;
    this.store
      .failInterruptedOutbox(this.channelId, new Date(this.now().getTime() - 60_000))
      .catch((err) => console.error("[outbox] could not clean up interrupted items:", err));
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  async tick(): Promise<void> {
    if (this.running || this.control.isPaused()) return;
    this.running = true;
    try {
      const paused = PAUSABLE_WORKFLOWS.filter((w) => this.control.isPaused(w));
      const item = await this.store.claimNextOutbox(this.channelId, paused, this.now());
      if (!item) return;
      if (item.expiresAt && item.expiresAt <= this.now()) {
        await this.store.finishOutbox(item.id, "DISCARDED_EXPIRED", "expired_before_release");
        return;
      }
      try {
        if (item.partnerNews) {
          if (!this.onPartnerNews) throw new Error("this number doesn't handle partner news");
          await this.onPartnerNews(item.chatJid, item.text);
        } else await this.gateway.deliver(item.chatJid, item.pdf ? { kind: "pdf", ...item.pdf, caption: item.text } : item.image ? { kind: "image", buffer: item.image, caption: item.text } : { kind: "text", text: item.text }, { workflow: item.workflow, inReplyToId: item.inReplyToId });
        await this.store.finishOutbox(item.id, "SENT", null);
      } catch (err) {
        await this.store.finishOutbox(item.id, "FAILED", err instanceof Error ? err.message.slice(0, 300) : String(err));
      }
    } catch (err) {
      console.error("[outbox] release tick failed:", err);
    } finally {
      this.running = false;
    }
  }
}
