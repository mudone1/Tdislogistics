import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// The last few lines of each private chat, so a draft knows what is going on,
// and the owner's settings. Old lines are dropped.

export interface Line {
  id: string;
  me: boolean;
  text: string;
  at: number;
}
/** A draft in the owner's chat, by the id of the message it is in. */
export interface Draft {
  chat: string;
  text: string;
  at: number;
  sent?: boolean;
}
interface Chat {
  name: string | null;
  lines: Line[];
}
interface Saved {
  chats: Record<string, Chat>;
  /** WhatsApp's private ids ("...@lid") to the phone-number chat they belong to. */
  aliases: Record<string, string>;
  paused: boolean;
  skipped: string[];
  slang: string[];
  drafts: Record<string, Draft>;
}

const MAX_LINES = 30;
const MAX_AGE_MS = 14 * 24 * 60 * 60_000;
const MAX_TEXT = 1500;
const MAX_DRAFTS = 300;

// Login codes and passwords are never stored and never shown to the AI.
export function isSecret(text: string): boolean {
  const digits = /\b\d{3}[- ]?\d{1,5}\b/.test(text);
  // "code" alone is everyday work talk ("booking code"), so it needs the number right after it.
  return (
    (digits && /\b(otp|passcode|pin|cvv|verification|security code|one[- ]time|login code)\b/i.test(text)) ||
    /\bpassword\s*(is|:|=)/i.test(text) ||
    /\bcode\s*(is|:|=)?\s*\d{3}[- ]?\d{1,5}\b/i.test(text)
  );
}

export class Store {
  private data: Saved = { chats: {}, aliases: {}, paused: false, skipped: [], slang: [], drafts: {} };
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string | null) {
    if (file && existsSync(file)) {
      try {
        this.data = { ...this.data, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>) };
      } catch (err) {
        console.error("[store] saved chats could not be read, starting empty:", err instanceof Error ? err.message : err);
      }
    }
  }

  /** One name for a chat, whichever of its two ids WhatsApp used. */
  chatOf(jid: string): string {
    return this.data.aliases[jid] ?? jid;
  }

  link(lid: string, phoneJid: string): void {
    if (lid === phoneJid || this.data.aliases[lid] === phoneJid) return;
    this.data.aliases[lid] = phoneJid;
    const old = this.data.chats[lid];
    if (old) {
      delete this.data.chats[lid];
      for (const line of old.lines) this.add(phoneJid, line);
      if (old.name) this.name(phoneJid, old.name);
    }
    if (this.data.skipped.includes(lid)) this.data.skipped = [...new Set(this.data.skipped.map((s) => (s === lid ? phoneJid : s)))];
    this.save();
  }

  private chat(jid: string): Chat {
    return (this.data.chats[this.chatOf(jid)] ??= { name: null, lines: [] });
  }

  /** False when this message is already here, or must not be kept. */
  add(jid: string, line: Line, now = Date.now()): boolean {
    if (isSecret(line.text) || now - line.at > MAX_AGE_MS) return false;
    const chat = this.chat(jid);
    if (chat.lines.some((l) => l.id === line.id)) return false;
    chat.lines.push({ ...line, text: line.text.slice(0, MAX_TEXT) });
    chat.lines.sort((a, b) => a.at - b.at);
    chat.lines = chat.lines.slice(-MAX_LINES);
    this.save();
    return true;
  }

  lines(jid: string): Line[] {
    return [...(this.data.chats[this.chatOf(jid)]?.lines ?? [])];
  }

  /** The saved contact name wins over the name people give themselves. */
  name(jid: string, name: string, onlyIfNone = false): void {
    const chat = this.chat(jid);
    if (chat.name === name || (onlyIfNone && chat.name)) return;
    chat.name = name;
    this.save();
  }

  nameOf(jid: string): string {
    const id = this.chatOf(jid);
    return this.data.chats[id]?.name ?? (id.endsWith("@s.whatsapp.net") ? `+${id.split("@")[0]}` : "Unknown contact");
  }

  find(query: string): { jid: string; name: string }[] {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "").replace(/^0/, "");
    const all = Object.keys(this.data.chats).map((jid) => ({ jid, name: this.nameOf(jid) }));
    const exact = all.filter((c) => c.name.toLowerCase() === q);
    if (exact.length) return exact;
    return all.filter((c) => c.name.toLowerCase().includes(q) || (digits.length >= 7 && c.jid.split("@")[0].endsWith(digits)));
  }

  addDraft(messageId: string, draft: Draft): void {
    this.data.drafts[messageId] = draft;
    const ids = Object.keys(this.data.drafts);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_DRAFTS))) delete this.data.drafts[id];
    this.save();
  }
  draft(messageId: string): Draft | null {
    return this.data.drafts[messageId] ?? null;
  }
  markDraft(messageId: string, sent: boolean): void {
    const draft = this.data.drafts[messageId];
    if (!draft) return;
    draft.sent = sent;
    this.save();
  }

  get paused(): boolean {
    return this.data.paused;
  }
  setPaused(on: boolean): void {
    this.data.paused = on;
    this.save();
  }
  isSkipped(jid: string): boolean {
    return this.data.skipped.includes(this.chatOf(jid));
  }
  setSkipped(jid: string, on: boolean): void {
    const id = this.chatOf(jid);
    this.data.skipped = this.data.skipped.filter((s) => s !== id);
    if (on) this.data.skipped.push(id);
    this.save();
  }
  get skippedNames(): string[] {
    return this.data.skipped.map((s) => this.nameOf(s));
  }
  get slang(): string[] {
    return this.data.slang;
  }
  addSlang(entry: string): void {
    this.data.slang = [...this.data.slang.filter((s) => s !== entry), entry].slice(-60);
    this.save();
  }

  /** Forget every chat; settings stay. For when the phone is unlinked. */
  forgetChats(): void {
    this.data.chats = {};
    this.data.aliases = {};
    this.data.drafts = {};
    this.save();
  }

  private save(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 1_000);
  }

  flush(now = Date.now()): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    for (const chat of Object.values(this.data.chats)) chat.lines = chat.lines.filter((l) => now - l.at <= MAX_AGE_MS);
    for (const [id, d] of Object.entries(this.data.drafts)) if (now - d.at > MAX_AGE_MS) delete this.data.drafts[id];
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      console.error("[store] could not save:", err instanceof Error ? err.message : err);
    }
  }
}
