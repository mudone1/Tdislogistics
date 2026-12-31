import { randomInt } from "node:crypto";

// Instant payment (TDIS, 2026-12-28): the control room approves a purchase in
// two steps, "Y" and then a 4-digit number the bot gives, so a Y by mistake
// buys nothing. Kept in memory only: after a restart nothing is approved.

export interface PayAsk<T> {
  ref: number;
  total: number;
  what: T;
  at: number;
  code?: string;
}
export type PayAnswer<T> =
  | { kind: "no" | "code" | "buy"; ask: PayAsk<T> }
  | { kind: "which"; asks: PayAsk<T>[] }
  | { kind: "wrong_code" }
  | { kind: "gone" };

const ASK_MS = 30 * 60_000; // Y or N
const CODE_MS = 5 * 60_000; // the number, after Y
export const PAY_HEAD = "Payment request";
const HEAD = new RegExp(`${PAY_HEAD} (\\d+)`);

export class PayApprovals<T> {
  private asks: PayAsk<T>[] = [];

  add(what: T, total: number): PayAsk<T> {
    let ref: number;
    do ref = randomInt(100, 1000);
    while (this.asks.some((a) => a.ref === ref));
    const ask = { ref, total, what, at: Date.now() };
    this.asks.push(ask);
    return ask;
  }

  /** Takes out the ones that match (the group cancelled). */
  remove(match: (what: T) => boolean): PayAsk<T>[] {
    const out = this.asks.filter((a) => match(a.what));
    this.asks = this.asks.filter((a) => !out.includes(a));
    return out;
  }

  /** How many wait for a Y, N or number now. */
  waiting(): number {
    return this.asks.filter((a) => Date.now() - a.at < (a.code ? CODE_MS : ASK_MS)).length;
  }

  /** A control room message; null when it isn't about a payment. others: other questions a bare Y or N could answer. */
  answer(text: string, quoted: string, others: number): PayAnswer<T> | null {
    const yesNo = /^\s*(y|yes|n|no)\s*[.!]?\s*$/i.exec(text);
    const code = /^\s*(\d{4})\s*$/.exec(text)?.[1];
    if (!yesNo && !code) return null;
    this.asks = this.asks.filter((a) => Date.now() - a.at < (a.code ? CODE_MS : ASK_MS));
    const ref = HEAD.exec(quoted)?.[1];
    const named = ref ? this.asks.find((a) => a.ref === Number(ref)) : undefined;
    if (ref && !named) return { kind: "gone" };
    if (!named && quoted) return null; // a reply to something else

    if (code) {
      const waiting = named ? [named] : this.asks.filter((a) => a.code);
      if (!waiting.some((a) => a.code)) return null;
      const ask = waiting.find((a) => a.code === code);
      if (!ask) return { kind: "wrong_code" };
      this.asks = this.asks.filter((a) => a !== ask); // used once
      return { kind: "buy", ask };
    }
    if (!named && !this.asks.length) return null;
    if (!named && this.asks.length + others > 1) return { kind: "which", asks: this.asks };
    const ask = named ?? this.asks[0]!;
    if (/^\s*n/i.test(text)) {
      this.asks = this.asks.filter((a) => a !== ask);
      return { kind: "no", ask };
    }
    if (!ask.code) {
      // Never a clock time (0000-2359), and not one that is waiting already.
      do ask.code = String(randomInt(2400, 10000));
      while (this.asks.some((a) => a !== ask && a.code === ask.code));
      ask.at = Date.now();
    }
    return { kind: "code", ask };
  }
}
