import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import type { SlipPayment } from "./assistantClient";

// Payment slips (TDIS, 2026-12-19): a slip posted as a picture or PDF gets
// "Thank you boss, ..." about 12 seconds after it was posted (a minute until
// 2026-12-24). The wait is for the word "refund":
// written in the chat, on the slip or in a message replying to it, it means
// the money went the other way, and nothing is sent.
//
// What is waiting is saved, so a restart during the wait no longer loses
// the thank-you (2026-12-20): it goes out once the number is connected again.

export const SLIP_WAIT_MS = 12_000; // from when the slip was posted, reading it included
// A message to a group still pauses 2-6s before it goes out (groupPacer.ts): it is handed over that much sooner.
export const GROUP_PAUSE_MS = 4_000;
// Slips sent together, or soon after each other, get one thank-you.
export const ONE_THANKS_MS = 60_000;
// "refund" written shortly before the slip counts too.
const REFUND_BEFORE_MS = 5 * 60_000;
// After a restart: time for messages sent meanwhile (perhaps "refund") to arrive.
export const RESUME_WAIT_MS = 30_000;
// Later than this, a thank-you would only confuse.
export const TOO_LATE_MS = 30 * 60_000;
const NOT_CONNECTED_RETRY_MS = 15_000;

export function mentionsRefund(text: string): boolean {
  return /\bre-?fund/i.test(text);
}

export interface SavedSlips {
  /** Chat -> when its thank-you is due (epoch ms). */
  pending: Record<string, number>;
  /** Chat -> when "refund" was last written there. */
  refunds: Record<string, number>;
  /** Chat -> the payments on its waiting slips, for the confirmation group. */
  payments?: Record<string, SlipPayment[]>;
}

export interface SlipStore {
  load(): SavedSlips;
  save(slips: SavedSlips): void;
}

// On the number's volume, next to its WhatsApp login.
export function fileSlipStore(): SlipStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "payment-slips.json");
  return {
    load() {
      try {
        const saved = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Partial<SavedSlips> | null) : null;
        return { pending: saved?.pending ?? {}, refunds: saved?.refunds ?? {}, payments: saved?.payments ?? {} };
      } catch (err) {
        console.error("[payment-slip] couldn't read the saved slips:", err);
        return { pending: {}, refunds: {} };
      }
    },
    save(slips) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(slips));
      renameSync(`${file}.tmp`, file);
    },
  };
}

export function memorySlipStore(): SlipStore {
  let saved = JSON.stringify({ pending: {}, refunds: {} });
  return { load: () => JSON.parse(saved) as SavedSlips, save: (s) => void (saved = JSON.stringify(s)) };
}

export class PaymentSlips {
  private readonly pending: Map<string, number>;
  private readonly refundAt: Map<string, number>;
  private readonly payments: Map<string, SlipPayment[]>;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly thankedAt = new Map<string, number>();
  private resumed = false;

  constructor(
    /** Sends the thank-you; false when it was not sent (paused, or documents off). */
    private readonly thank: (chatId: string) => Promise<boolean>,
    private readonly store: SlipStore = memorySlipStore(),
    private readonly connected: () => boolean = () => true,
    private readonly waitMs = SLIP_WAIT_MS,
    /** The wait is over and no refund was mentioned: the payments to confirm. */
    private readonly received: (chatId: string, payments: SlipPayment[]) => void = () => {}
  ) {
    const saved = store.load();
    this.pending = new Map(Object.entries(saved.pending));
    this.refundAt = new Map(Object.entries(saved.refunds));
    this.payments = new Map(Object.entries(saved.payments ?? {}));
  }

  /** Once the number is connected: picks up what was waiting before a restart. */
  resume(): void {
    if (this.resumed) return;
    this.resumed = true;
    for (const [chatId, dueAt] of [...this.pending]) {
      if (this.timers.has(chatId)) continue;
      console.log(`[payment-slip] ${chatId}: was waiting before the restart, picked up again`);
      this.schedule(chatId, Math.max(dueAt - Date.now(), RESUME_WAIT_MS));
    }
  }

  /** Every message: its text or caption, and the text of the message it replies to. */
  heard(chatId: string, text: string): void {
    if (!mentionsRefund(text)) return;
    this.refundAt.set(chatId, Date.now());
    if (this.pending.has(chatId)) {
      this.forget(chatId);
      console.log(`[payment-slip] ${chatId}: refund mentioned, staying silent`);
    }
    this.save();
  }

  /** A customer's payment slip was read; postedAt: when it was sent. Several together get one thank-you. */
  slip(chatId: string, payment?: SlipPayment, postedAt = Date.now()): void {
    const refund = this.refundAt.get(chatId);
    if (refund && Date.now() - refund < REFUND_BEFORE_MS) {
      console.log(`[payment-slip] ${chatId}: refund mentioned, staying silent`);
      return;
    }
    if (payment) this.payments.set(chatId, [...(this.payments.get(chatId) ?? []), payment]);
    if (this.pending.has(chatId)) {
      this.save();
      return;
    }
    // One that arrives late (the number was off) waits from now, so a "refund" sent after it is seen.
    const now = Date.now();
    const from = postedAt <= now && now - postedAt < 60_000 ? postedAt : now;
    const wait = Math.max(0, from + this.waitMs - (chatId.endsWith("@g.us") ? GROUP_PAUSE_MS : 0) - now);
    this.pending.set(chatId, now + wait);
    this.save();
    console.log(`[payment-slip] ${chatId}: slip read ${Math.round((now - from) / 1000)}s after it was posted, thank-you in ${Math.round(wait / 1000)}s`);
    this.schedule(chatId, wait);
  }

  private schedule(chatId: string, ms: number): void {
    this.timers.set(chatId, setTimeout(() => void this.due(chatId), ms));
  }

  private async due(chatId: string): Promise<void> {
    const dueAt = this.pending.get(chatId);
    if (dueAt === undefined) return;
    if (Date.now() - dueAt > TOO_LATE_MS) {
      console.warn(`[payment-slip] ${chatId}: too late for a thank-you, dropped`);
    } else if (Date.now() - (this.thankedAt.get(chatId) ?? -Infinity) < ONE_THANKS_MS) {
      console.log(`[payment-slip] ${chatId}: thanked a moment ago, not again`);
    } else if (!this.connected()) {
      this.schedule(chatId, NOT_CONNECTED_RETRY_MS);
      return;
    } else {
      // Saved as waiting until it has gone out: the send queues for some seconds.
      try {
        const sent = await this.thank(chatId);
        if (sent) this.thankedAt.set(chatId, Date.now());
        console.log(`[payment-slip] ${chatId}: ${sent ? "thank-you sent" : "thank-you not sent (paused, or documents off)"}`);
      } catch (err) {
        console.error(`[payment-slip] reply failed for ${chatId}:`, err);
      }
    }
    // Even when the thank-you was too late or failed: the money still needs confirming.
    const payments = this.payments.get(chatId) ?? [];
    if (payments.length > 0) this.received(chatId, payments);
    this.forget(chatId);
    this.save();
  }

  private forget(chatId: string): void {
    clearTimeout(this.timers.get(chatId));
    this.timers.delete(chatId);
    this.pending.delete(chatId);
    this.payments.delete(chatId);
  }

  private save(): void {
    for (const [chatId, at] of this.refundAt) if (Date.now() - at >= REFUND_BEFORE_MS) this.refundAt.delete(chatId);
    try {
      this.store.save({ pending: Object.fromEntries(this.pending), refunds: Object.fromEntries(this.refundAt), payments: Object.fromEntries(this.payments) });
    } catch (err) {
      console.error("[payment-slip] couldn't save the waiting slips:", err);
    }
  }
}
