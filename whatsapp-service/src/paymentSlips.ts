// Payment slips (TDIS, 2026-12-19): a slip posted as a picture or PDF gets
// "Thank you boss, ..." a minute later. The wait is for the word "refund":
// written in the chat, on the slip or in a message replying to it, it means
// the money went the other way, and nothing is sent.

export const SLIP_WAIT_MS = 60_000;
// "refund" written shortly before the slip counts too.
const REFUND_BEFORE_MS = 5 * 60_000;

export function mentionsRefund(text: string): boolean {
  return /\bre-?fund/i.test(text);
}

export class PaymentSlips {
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly refundAt = new Map<string, number>();

  constructor(
    private readonly thank: (chatId: string) => Promise<void>,
    private readonly waitMs = SLIP_WAIT_MS
  ) {}

  /** Every message: its text or caption, and the text of the message it replies to. */
  heard(chatId: string, text: string): void {
    if (!mentionsRefund(text)) return;
    this.refundAt.set(chatId, Date.now());
    if (this.refundAt.size > 500) this.refundAt.delete(this.refundAt.keys().next().value!);
    const timer = this.pending.get(chatId);
    if (!timer) return;
    clearTimeout(timer);
    this.pending.delete(chatId);
    console.log(`[payment-slip] ${chatId}: refund mentioned, staying silent`);
  }

  /** A customer's payment slip was read. Several together get one thank-you. */
  slip(chatId: string): void {
    const refund = this.refundAt.get(chatId);
    if (refund && Date.now() - refund < REFUND_BEFORE_MS) {
      console.log(`[payment-slip] ${chatId}: refund mentioned, staying silent`);
      return;
    }
    if (this.pending.has(chatId)) return;
    this.pending.set(
      chatId,
      setTimeout(() => {
        this.pending.delete(chatId);
        this.thank(chatId).catch((err) => console.error(`[payment-slip] reply failed for ${chatId}:`, err));
      }, this.waitMs)
    );
  }
}
