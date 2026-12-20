import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import type { SlipPayment } from "./assistantClient";
import type { SlipRef } from "./slipRef";

// The "TDIS payment confirmation" group (TDIS, 2026-12-20): every customer
// payment is posted there once its thank-you has gone out. One waiting: "1" to
// confirm, "2" to disregard. Several waiting: one numbered list of all of
// them, and a number confirms that one. Confirming sends the "payment
// received" sticker to the group that paid, as a reply to its slip. Saved, so a restart loses nothing.

const GROUP_NAME = "tdispaymentconfirmation";
const RETRY_MS = 60_000;
// A number typed this soon after a new list may have been meant for the one before.
export const JUST_POSTED_MS = 10_000;
const KEEP_DONE_MS = 60 * 24 * 60 * 60_000; // to recognise a slip sent again
const KEEP_POSTS = 50;

interface Entry extends SlipPayment {
  id: number;
  chatId: string;
  group: string;
  at: number;
  status: "waiting" | "confirmed" | "disregarded";
  doneAt?: number;
  again?: string; // this slip was already dealt with: what happened then
}
interface Post {
  messageId: string | null;
  at: number;
  ids: number[]; // in the order numbered
  single: boolean;
}
export interface SavedConfirmations {
  groupId: string | null;
  nextId: number;
  entries: Entry[];
  posts: Post[];
  posted: boolean; // false: something is waiting that the group hasn't been told about
}
export interface ConfirmationStore {
  load(): SavedConfirmations | null;
  save(s: SavedConfirmations): void;
}
export interface ConfirmationIO {
  /** The dashboard's switch. Off: nothing is recorded, posted or answered; what was waiting is kept. */
  on(): boolean;
  /** The message id, or null when it was not sent (paused). Throws when sending failed. */
  sendText(chatId: string, text: string): Promise<string | null>;
  /** As a reply to the slip, when it is known. */
  sendSticker(chatId: string, slip?: SlipRef): Promise<string | null>;
  groupName(chatId: string): Promise<string>;
  /** Every group this number is in. */
  groups(): Promise<{ id: string; name: string }[]>;
  say(key: string, vars: Record<string, string>): string;
}

export function fileConfirmationStore(): ConfirmationStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "payment-confirmations.json");
  return {
    load() {
      try {
        return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SavedConfirmations) : null;
      } catch (err) {
        console.error("[payment-confirm] couldn't read the saved payments:", err);
        return null;
      }
    },
    save(s) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(s));
      renameSync(`${file}.tmp`, file);
    },
  };
}

export function memoryConfirmationStore(): ConfirmationStore {
  let saved: string | null = null;
  return { load: () => (saved ? (JSON.parse(saved) as SavedConfirmations) : null), save: (s) => void (saved = JSON.stringify(s)) };
}

const naira = (n: number | null) => (n === null ? "amount not read" : `₦${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`);
const bankOf = (e: SlipPayment) => e.bank ?? "bank not shown on the slip";
// Who confirms each account.
const roleOf = (bank: string | null) => (/zenith/i.test(bank ?? "") ? "OM" : /first/i.test(bank ?? "") ? "Manager" : "all");
const referenceKey = (r: string | null) => (r ?? "").replace(/[^a-z0-9]/gi, "").toLowerCase();

/** "1", "1 and 3", "no 2": the numbers and whether they are refused. Null for anything else. */
export function readAnswer(text: string): { numbers: number[]; no: boolean } | null {
  const m = text.trim().match(/^(no|disregard|ignore|cancel|confirm|yes)?[\s:.,-]*(\d{1,3}(?:(?:\s*(?:,|&|\band\b)\s*|\s+)\d{1,3})*)\s*[.!]?$/i);
  if (!m) return null;
  return { numbers: [...new Set(m[2].match(/\d+/g)!.map(Number))], no: /^(?:no|disregard|ignore|cancel)$/i.test(m[1] ?? "") };
}

export class PaymentConfirmations {
  private readonly s: SavedConfirmations;
  private tail: Promise<void> = Promise.resolve();
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly io: ConfirmationIO,
    private readonly store: ConfirmationStore = memoryConfirmationStore()
  ) {
    this.s = store.load() ?? { groupId: null, nextId: 1, entries: [], posts: [], posted: true };
  }

  isGroup(chatId: string): boolean {
    return chatId === this.s.groupId;
  }

  /** Payments a chat's slips showed. `chatName`: what to call a private chat. */
  received(chatId: string, payments: SlipPayment[], chatName: string | null = null): void {
    if (!this.io.on()) return;
    const now = Date.now();
    const added: Entry[] = [];
    for (const p of payments) {
      const key = referenceKey(p.reference);
      const same = key.length >= 6 ? this.s.entries.find((e) => referenceKey(e.reference) === key && e.amount === p.amount) : undefined;
      if (same?.status === "waiting") {
        console.log(`[payment-confirm] #${same.id}: the same slip again, already waiting`);
        continue;
      }
      const entry: Entry = { ...p, id: this.s.nextId++, chatId, group: chatName ?? "", at: now, status: "waiting" };
      if (same) entry.again = `same slip already ${same.status} on ${new Date(same.doneAt ?? same.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" })}`;
      this.s.entries.push(entry);
      added.push(entry);
    }
    if (added.length === 0) return;
    this.s.posted = false;
    this.save();
    void this.run(async () => {
      if (chatId.endsWith("@g.us")) {
        const name = await this.io.groupName(chatId).catch(() => "");
        for (const e of added) e.group = name || "a customer's group";
      } else for (const e of added) e.group ||= "a private chat";
      this.save();
      await this.post();
    });
  }

  /** Once connected: finds the group, and posts what it hasn't been told yet. */
  resume(): void {
    if (!this.io.on()) return;
    if (!this.s.posted) void this.run(() => this.post());
    else if (!this.s.groupId) void this.run(async () => void (await this.findGroup()));
  }

  /** A message in the confirmation group. True when it was an answer. */
  async answer(text: string, quotedId: string | null): Promise<boolean> {
    if (!this.io.on()) return false;
    const asked = readAnswer(text);
    if (!asked) return false;
    const quoted = quotedId ? this.s.posts.find((p) => p.messageId === quotedId) : undefined;
    if (quotedId && !quoted) return false; // a reply to something else
    const post = quoted ?? this.s.posts.at(-1);
    if (!post) return false;
    const before = quoted ? undefined : this.s.posts.at(-2);
    if (before && Date.now() - post.at < JUST_POSTED_MS && before.ids.some((id) => this.entry(id)?.status === "waiting")) {
      await this.run(() => this.tell("The list changed just now. Please check it and send the number again."));
      return true;
    }
    await this.run(() => this.settle(post, asked));
    return true;
  }

  private async settle(post: Post, { numbers, no }: { numbers: number[]; no: boolean }): Promise<void> {
    let picked: { n: number; e: Entry | undefined; no: boolean }[];
    if (post.single) {
      // One payment: 1 confirms it, 2 disregards it.
      if (numbers.length !== 1 || numbers[0] > 2 || numbers[0] < 1) return this.tell("Reply *1* to confirm or *2* to disregard.");
      picked = [{ n: 1, e: this.entry(post.ids[0]), no: no || numbers[0] === 2 }];
    } else {
      picked = numbers.map((n) => ({ n, e: this.entry(post.ids[n - 1]), no }));
    }
    const lines: string[] = [];
    for (const { n, e, no: refused } of picked) {
      if (!e) {
        lines.push(`There is no number ${n} on the list.`);
        continue;
      }
      const what = `*${e.group}*, ${naira(e.amount)}`;
      if (e.status !== "waiting") {
        lines.push(`Already ${e.status}: ${what}`);
        continue;
      }
      if (!refused) {
        try {
          if ((await this.io.sendSticker(e.chatId, e.slip)) === null) throw new Error("not sent (paused)");
        } catch (err) {
          console.error(`[payment-confirm] #${e.id}: sticker to ${e.chatId} failed:`, err);
          lines.push(`❌ Not confirmed: the sticker couldn't be sent to ${what}. Please try again.`);
          continue;
        }
      }
      e.status = refused ? "disregarded" : "confirmed";
      e.doneAt = Date.now();
      this.save();
      console.log(`[payment-confirm] #${e.id}: ${e.status}`);
      lines.push(refused ? `Disregarded: ${what}` : `✅ Confirmed: ${what}`);
    }
    await this.tell(lines.join("\n"));
  }

  private async tell(text: string): Promise<void> {
    if (this.s.groupId) await this.io.sendText(this.s.groupId, text);
  }

  private async post(): Promise<void> {
    if (!this.io.on()) return;
    const waiting = this.s.entries.filter((e) => e.status === "waiting");
    if (this.s.posted || waiting.length === 0) {
      this.s.posted = true;
      this.save();
      return;
    }
    const groupId = await this.findGroup();
    if (!groupId) return this.later("this number isn't in a group called TDIS payment confirmation");
    const again = (e: Entry) => (e.again ? ` ⚠️ ${e.again}` : "");
    const [one] = waiting;
    const text =
      waiting.length === 1
        ? this.io.say("payment.confirm_one", { role: roleOf(one.bank), group: one.group, amount: naira(one.amount), bank: bankOf(one), sender: `${one.sender ?? "not shown on the slip"}${again(one)}` })
        : this.io.say("payment.confirm_list", { payments: waiting.map((e, i) => `${i + 1}. *${e.group}*: ${naira(e.amount)}, ${bankOf(e)}${e.sender ? `, from ${e.sender}` : ""}${again(e)}`).join("\n") });
    let messageId: string | null;
    try {
      messageId = await this.io.sendText(groupId, text);
    } catch (err) {
      return this.later(err instanceof Error ? err.message : String(err));
    }
    if (messageId === null) return this.later("sending is paused");
    this.s.posts = [...this.s.posts, { messageId, at: Date.now(), ids: waiting.map((e) => e.id), single: waiting.length === 1 }].slice(-KEEP_POSTS);
    // One that arrived while this was being sent has its own post queued.
    this.s.posted = !this.s.entries.some((e) => e.status === "waiting" && !waiting.includes(e));
    this.save();
    console.log(`[payment-confirm] posted ${waiting.length} waiting`);
  }

  /** The group, by its name the first time and by its id from then on. */
  private async findGroup(): Promise<string | null> {
    if (this.s.groupId) return this.s.groupId;
    const found = (await this.io.groups().catch(() => [])).filter((g) => g.name.toLowerCase().replace(/[^a-z]/g, "") === GROUP_NAME);
    if (found.length !== 1) {
      if (found.length > 1) console.error("[payment-confirm] more than one group has that name; none is used");
      return null;
    }
    this.s.groupId = found[0].id;
    this.save();
    console.log(`[payment-confirm] confirmation group is ${found[0].id}`);
    return this.s.groupId;
  }

  private later(why: string): void {
    console.warn(`[payment-confirm] not posted, trying again in a minute: ${why}`);
    if (this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.resume();
    }, RETRY_MS);
  }

  private entry(id: number | undefined): Entry | undefined {
    return this.s.entries.find((e) => e.id === id);
  }

  // One thing at a time, so a list and an answer to it never cross.
  private run(task: () => Promise<void>): Promise<void> {
    this.tail = this.tail.then(task).catch((err) => console.error("[payment-confirm] failed:", err));
    return this.tail;
  }

  private save(): void {
    const old = Date.now() - KEEP_DONE_MS;
    this.s.entries = this.s.entries.filter((e) => e.status === "waiting" || (e.doneAt ?? e.at) > old);
    try {
      this.store.save(this.s);
    } catch (err) {
      console.error("[payment-confirm] couldn't save the payments:", err);
    }
  }
}
