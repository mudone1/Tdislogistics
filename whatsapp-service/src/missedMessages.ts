import type { CacheStore } from "@whiskeysockets/baileys";

// Why messages went missing (found 2026-12-20), and what is done about it.

// 1. A message WhatsApp delivers but the bot can't open has to be asked for
// again from the sender. Baileys first asks the bot's own phone, WhatsApp
// refuses that with "bad-request", and the error stops the request to the
// sender from going out. A cache that says "the phone was already asked"
// makes Baileys skip that step and go straight to the sender.
export const skipAskingOwnPhone: CacheStore = {
  get: <T>(_key: string) => true as T,
  set: () => {},
  del: () => {},
  flushAll: () => {},
};

// 2. Baileys gives messages that arrive together one label, the first one's.
// Behind the bot's own reply, or a message kept while the number was offline,
// a new message arrives as "append" (old) instead of "notify" (new). Recent
// ones are read all the same; the duplicate check stops a second answer.
export const RECENT_MS = 10 * 60_000;

export function shouldRead(type: string, chatId: string, timestampSec: number, now = Date.now()): boolean {
  if (type === "notify") return true;
  // Groups and private chats only: channel posts and statuses come as "append" too.
  if (!/@(g\.us|s\.whatsapp\.net|lid)$/.test(chatId)) return false;
  return type === "append" && timestampSec > 0 && now - timestampSec * 1000 < RECENT_MS;
}

// 3. Messages that couldn't be opened, so each can be followed in the logs
// until the sender's phone sends it again. It comes back stamped with the time
// it was sent again, so the first time is kept here: hours later it is recorded
// but not answered (2026-12-20: a picture was).
const MAX_REMEMBERED = 500;

// A group message can arrive half-opened: the sender's new key, but not the
// message itself. Taken as received, the real one would look like a duplicate.
export function hasContent(message: object): boolean {
  return Object.entries(message).some(([k, v]) => v != null && k !== "senderKeyDistributionMessage" && k !== "messageContextInfo");
}

export class UnopenedMessages {
  private readonly since = new Map<string, { at: number; sentAt: number }>();

  /** True the first time this message couldn't be opened. */
  failed(id: string, sentAtSec: number, now = Date.now()): boolean {
    if (this.since.has(id)) return false;
    this.since.set(id, { at: now, sentAt: sentAtSec > 0 ? sentAtSec * 1000 : now });
    if (this.since.size > MAX_REMEMBERED) this.since.delete(this.since.keys().next().value!);
    return true;
  }

  /** How long it took to arrive again, and whether that is too late to answer; null when it opened normally. */
  opened(id: string, now = Date.now()): { seconds: number; tooLate: boolean } | null {
    const first = this.since.get(id);
    if (!first) return null;
    this.since.delete(id);
    return { seconds: Math.round((now - first.at) / 1000), tooLate: now - first.sentAt >= RECENT_MS };
  }
}

/** What WhatsApp said when it closed the connection, for the logs. */
export function closeReason(error: unknown): string {
  const e = error as { message?: string; data?: { attrs?: unknown; content?: unknown } } | undefined;
  const parts = [e?.message ?? "unknown"];
  if (e?.data?.attrs) parts.push(JSON.stringify(e.data.attrs));
  if (Array.isArray(e?.data?.content)) {
    parts.push((e.data.content as { tag?: string; attrs?: unknown }[]).map((c) => `${c?.tag} ${JSON.stringify(c?.attrs ?? {})}`).join(", "));
  }
  return parts.join(" ").slice(0, 300);
}
