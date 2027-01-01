import { randomInt } from "node:crypto";

// Instant payment (TDIS, 2026-12-28): the control room approves a purchase in
// two steps, "Y" and then a 4-digit number the bot gives, so a Y by mistake
// buys nothing. Saved, so a restart keeps those waiting (TDIS, 2027-01-01: an
// update dropped one), with the time they had left. An approval is struck off
// the saved list before anything is bought: a restart can never buy it again.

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
  | { kind: "gone" }
  | { kind: "not_saved"; ask: PayAsk<T> }; // the number was right, but it couldn't be struck off: nothing is bought

export interface PayAskStore<T> {
  load(): PayAsk<T>[];
  /** Throws when it couldn't be saved. */
  save(asks: PayAsk<T>[]): void;
}

const ASK_MS = 30 * 60_000; // Y or N
const CODE_MS = 5 * 60_000; // the number, after Y
export const PAY_HEAD = "Payment request";
const HEAD = new RegExp(`${PAY_HEAD} (\\d+)`);

const live = (a: PayAsk<unknown>): boolean => Date.now() - a.at < (a.code ? CODE_MS : ASK_MS);

export class PayApprovals<T> {
  private asks: PayAsk<T>[] = [];

  constructor(private readonly store: PayAskStore<T> | null = null) {
    try {
      this.asks = (store?.load() ?? []).filter(live);
    } catch (err) {
      console.error("[booking-desk] couldn't read the saved payment requests:", err);
    }
  }

  /** Those waiting now, the ones kept from before a restart included. */
  list(): readonly PayAsk<T>[] {
    return this.asks.filter(live);
  }

  private save(): boolean {
    try {
      this.store?.save(this.asks);
      return true;
    } catch (err) {
      console.error("[booking-desk] couldn't save the payment requests:", err);
      return false;
    }
  }

  add(what: T, total: number): PayAsk<T> {
    let ref: number;
    do ref = randomInt(100, 1000);
    while (this.asks.some((a) => a.ref === ref));
    const ask = { ref, total, what, at: Date.now() };
    this.asks.push(ask);
    this.save();
    return ask;
  }

  /** Takes out the ones that match (the group cancelled). */
  remove(match: (what: T) => boolean): PayAsk<T>[] {
    const out = this.asks.filter((a) => match(a.what));
    this.asks = this.asks.filter((a) => !out.includes(a));
    if (out.length) this.save();
    return out;
  }

  /** How many wait for a Y, N or number now. */
  waiting(): number {
    return this.list().length;
  }

  /** A control room message; null when it isn't about a payment. others: other questions a bare Y or N could answer. */
  answer(text: string, quoted: string, others: number): PayAnswer<T> | null {
    const yesNo = /^\s*(y|yes|n|no)\s*[.!]?\s*$/i.exec(text);
    const code = /^\s*(\d{4})\s*$/.exec(text)?.[1];
    if (!yesNo && !code) return null;
    this.asks = this.asks.filter(live);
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
      return this.save() ? { kind: "buy", ask } : { kind: "not_saved", ask };
    }
    if (!named && !this.asks.length) return null;
    if (!named && this.asks.length + others > 1) return { kind: "which", asks: this.asks };
    const ask = named ?? this.asks[0]!;
    if (/^\s*n/i.test(text)) {
      this.asks = this.asks.filter((a) => a !== ask);
      this.save();
      return { kind: "no", ask };
    }
    if (!ask.code) {
      // Never a clock time (0000-2359), and not one that is waiting already.
      do ask.code = String(randomInt(2400, 10000));
      while (this.asks.some((a) => a !== ask && a.code === ask.code));
      ask.at = Date.now();
      this.save();
    }
    return { kind: "code", ask };
  }
}
