import type { DraftRequest } from "./drafter";
import type { Store } from "./store";
import { STARTING_SLANG } from "./trends";

// Collects a person's new messages, waits for them to stop typing, and puts
// one draft per message in the owner's own chat.

const QUIET_MS = 8_000;
const MAX_WAIT_MS = 45_000;
const PER_REQUEST = 8;
const TOO_OLD_MS = 6 * 60 * 60_000;

export interface Incoming {
  chat: string;
  id: string;
  text: string;
  at: number;
}

export interface Deps {
  /** To the owner's own chat. Gives the message's id. */
  toOwner(text: string, label?: string): Promise<string | null>;
  /** To somebody else: only ever called by sendDraft, on the owner's word. Gives the message's id. */
  toPerson(chat: string, text: string): Promise<string | null>;
  draft(r: DraftRequest): Promise<string[]>;
  headlines(): Promise<string[]>;
}

interface Waiting {
  messages: Incoming[];
  since: number;
  timer: NodeJS.Timeout;
}

/** "Paul: hello" — who a draft is for, and the start of their message. */
export function label(name: string, text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const chars = [...line];
  return `${name}: ${chars.length > 60 ? `${chars.slice(0, 60).join("").trimEnd()}…` : line}`;
}

export const isSendWord = (text: string) => /^send(\s+(it|this))?\s*[.!]*$/i.test(text.trim());

export class ChatHelper {
  private readonly waiting = new Map<string, Waiting>();
  private readonly answeredAt = new Map<string, number>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly deps: Deps,
    private readonly quietMs = QUIET_MS
  ) {}

  received(m: Incoming, now = Date.now()): void {
    if (!this.store.add(m.chat, { id: m.id, me: false, text: m.text, at: m.at })) return;
    if (this.store.paused || this.store.isSkipped(m.chat) || now - m.at > TOO_OLD_MS) return;
    const chat = this.store.chatOf(m.chat);
    const w = this.waiting.get(chat);
    if (w) clearTimeout(w.timer);
    const since = w?.since ?? now;
    const wait = Math.min(this.quietMs, Math.max(0, since + MAX_WAIT_MS - now));
    this.waiting.set(chat, { messages: [...(w?.messages ?? []), m], since, timer: setTimeout(() => this.release(chat), wait) });
  }

  /** The owner answered from the phone: drafts not made yet aren't needed. */
  ownerWrote(m: Incoming): void {
    this.store.add(m.chat, { id: m.id, me: true, text: m.text, at: m.at });
    const chat = this.store.chatOf(m.chat);
    this.answeredAt.set(chat, Math.max(m.at, this.answeredAt.get(chat) ?? 0));
  }

  private release(chat: string): void {
    const w = this.waiting.get(chat);
    this.waiting.delete(chat);
    if (!w) return;
    this.queue = this.queue.then(() => this.write(chat, w.messages)).catch((err) => console.error("[helper] draft failed:", err instanceof Error ? err.message : err));
  }

  private stillWanted(chat: string, messages: Incoming[]): Incoming[] {
    if (this.store.paused || this.store.isSkipped(chat)) return [];
    const answered = this.answeredAt.get(this.store.chatOf(chat)) ?? 0;
    return messages.filter((m) => m.at > answered);
  }

  private async write(chat: string, all: Incoming[]): Promise<void> {
    const wanted = this.stillWanted(chat, all);
    const headlines = wanted.length ? await this.deps.headlines() : [];
    for (let i = 0; i < wanted.length; i += PER_REQUEST) {
      const part = wanted.slice(i, i + PER_REQUEST);
      const later = new Set(wanted.slice(i).map((m) => m.id));
      const name = this.store.nameOf(chat);
      let replies: string[] | null = null;
      try {
        replies = await this.deps.draft({
          name,
          earlier: this.store.lines(chat).filter((l) => !later.has(l.id) && l.at <= part[part.length - 1].at),
          fresh: part.map((m) => m.text),
          slang: [...STARTING_SLANG, ...this.store.slang],
          headlines,
        });
      } catch (err) {
        console.error("[helper] no AI answered:", err instanceof Error ? err.message : err);
      }
      if (!this.stillWanted(chat, part).length) return;
      if (!replies) {
        await this.deps.toOwner(`I couldn't draft a reply for ${name} just now. Please answer them yourself.`, label(name, part[part.length - 1].text));
        continue;
      }
      for (const [n, m] of part.entries()) {
        const id = await this.deps.toOwner(replies[n], label(name, m.text));
        if (id) this.store.addDraft(id, { chat: m.chat, text: replies[n], at: Date.now() });
      }
      console.log(`[helper] ${part.length} draft(s) sent to the owner`);
    }
  }

  /**
   * "send" typed by the owner as a reply to a draft: that draft, word for word,
   * goes to the person it was written for, once. Gives the answer for the owner.
   */
  async sendDraft(repliedTo: string | null): Promise<string> {
    if (!repliedTo) return "Reply to the draft you want sent, and type: send";
    const draft = this.store.draft(repliedTo);
    if (!draft) return "That isn't a draft I can send. Please copy it and send it yourself.";
    const name = this.store.nameOf(draft.chat);
    if (draft.sent) return `That one was already sent to ${name}.`;
    const gap = /\[[^\]\n]{1,60}\]/.exec(draft.text)?.[0];
    if (gap) return `Not sent: the draft for ${name} still has ${gap} to fill in. Copy it, fill that in and send it yourself.`;
    this.store.markDraft(repliedTo, true); // before sending, so a second "send" can't send it twice
    try {
      const id = await this.deps.toPerson(draft.chat, draft.text);
      this.ownerWrote({ chat: draft.chat, id: id ?? repliedTo, text: draft.text, at: Date.now() });
      console.log("[helper] a draft was sent on the owner's word");
      return `Sent to ${name}.`;
    } catch (err) {
      this.store.markDraft(repliedTo, false);
      console.error("[helper] sending a draft failed:", err instanceof Error ? err.message : err);
      return `I couldn't send that to ${name}. Check their chat before you try again.`;
    }
  }

  /** "helper ..." typed by the owner in their own chat. Null when it isn't a command. */
  command(text: string): string | null {
    const match = /^helper\b[\s:,]*([\s\S]*)$/i.exec(text.trim());
    if (!match) return null;
    const [, rest] = match;
    const [verb = "", ...words] = rest.trim().split(/\s+/);
    const arg = words.join(" ");
    switch (verb.toLowerCase()) {
      case "pause":
        this.store.setPaused(true);
        return "Paused. No drafts until you send: helper resume";
      case "resume":
        this.store.setPaused(false);
        return "Drafts are on again.";
      case "skip":
      case "unskip": {
        const on = verb.toLowerCase() === "skip";
        const found = arg ? this.store.find(arg) : [];
        if (!arg) return `Send the name too, for example: helper ${verb.toLowerCase()} Paul`;
        if (!found.length) return `I don't know a chat called "${arg}" yet.`;
        if (found.length > 1) return `More than one chat matches "${arg}": ${found.slice(0, 8).map((f) => f.name).join(", ")}. Send the full name or number.`;
        this.store.setSkipped(found[0].jid, on);
        return on ? `No more drafts for ${found[0].name}.` : `Drafting for ${found[0].name} again.`;
      }
      case "slang": {
        const [word, ...meaning] = arg.split("=");
        if (!word.trim() || !meaning.join("=").trim()) return "Send it like this: helper slang rage bait = saying things only to annoy people";
        this.store.addSlang(`${word.trim()} = ${meaning.join("=").trim()}`.slice(0, 200));
        return `Learnt "${word.trim()}".`;
      }
      default: {
        const skipped = this.store.skippedNames;
        return [
          `Drafts are ${this.store.paused ? "paused" : "on"}.${skipped.length ? ` Skipping: ${skipped.join(", ")}.` : ""}`,
          "",
          "Reply to a draft with: send",
          "helper pause",
          "helper resume",
          "helper skip Paul",
          "helper unskip Paul",
          "helper slang word = meaning",
        ].join("\n");
      }
    }
  }
}
