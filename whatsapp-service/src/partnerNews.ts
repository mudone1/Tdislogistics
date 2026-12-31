import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// News for the partner groups (TDIS, 2026-12-26). The write-up goes to the
// Innovations group first, followed by a question. Staff tag the question:
// Y sends it to every partner group, one at a time; N leaves it; E edits it:
// they then tag their E (or the bot's note under it) with the whole corrected
// write-up, the bot posts that and asks again. Untagged messages are ordinary
// chat, and only the latest question counts.

export const GAP_MS = 3 * 60_000; // 10 groups every 30 minutes (TDIS, 2026-12-26)
const NOT_READY_MS = 20_000;

interface Group {
  id: string;
  name: string;
}
export interface PartnerNewsState {
  chatId: string; // where it was shown and is decided
  text: string;
  stage: "ASKED" | "EDITING" | "SENDING" | "DONE";
  /** Messages whose tagged replies count now: the question; while editing also the E and the bot's note; while sending the "sending" note. */
  tags: string[];
  /** Earlier questions, answered "that one is closed". */
  old: string[];
  left: Group[];
  sent: number;
  failed: string[];
  lastAt?: number; // when the last group's turn was: the gap holds across restarts
}
export interface PartnerNewsStore {
  load(): PartnerNewsState | null;
  save(s: PartnerNewsState): void;
}

export function filePartnerNewsStore(file = join(process.env.AUTH_DIR || "auth_info", "partner-news.json")): PartnerNewsStore {
  return {
    load() {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as PartnerNewsState;
      } catch {
        return null;
      }
    },
    save(s) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(s));
    },
  };
}

// TDIS's own groups, never sent partner news whatever their name.
export const OWN_GROUPS = new Set([
  "120363199297503558@g.us", // deposit group
  "120363411036125264@g.us", // TDIS TICKETERS
  "120363397133559141@g.us", // Innovations: it sees the write-up first
  "120363429076598802@g.us", // control room
  "120363434620255972@g.us", // payment confirmation
]);
const UNNAMED_PARTNERS = new Set(["120363405979207752@g.us"]); // a partner group with neither TDIS nor ticket in its name

/** A customer's or partner's group: "X & TDIS", "X's Ticket", "X's tkt". Never a group that starts with TDIS, or any other group the number is in. */
export function isPartnerGroup(g: Group): boolean {
  if (OWN_GROUPS.has(g.id)) return false;
  if (UNNAMED_PARTNERS.has(g.id)) return true;
  const name = g.name.trim();
  if (/^(?:bot_?)?tdis\b/i.test(name)) return false;
  return /(?:&|\band)\s*tdis\b/i.test(name) || /\b(?:tickets?|tkts?)\b/i.test(name);
}

const letters = (s: string, upper: number, lower: number, digit: number) =>
  Array.from(s, (c) =>
    c >= "A" && c <= "Z" ? String.fromCodePoint(upper + c.charCodeAt(0) - 65)
    : c >= "a" && c <= "z" ? String.fromCodePoint(lower + c.charCodeAt(0) - 97)
    : c >= "0" && c <= "9" ? String.fromCodePoint(digit + Number(c))
    : c
  ).join("");
export const heading = (s: string) => letters(s, 0x1d5d4, 0x1d5ee, 0x1d7ec);
// Slanted, not handwriting: that was unreadable on phones (TDIS, 2026-12-26).
export const slanted = (s: string) => letters(s, 0x1d608, 0x1d622, 0x1d7e2);
/** Handwriting letters (an older write-up copied back) as ordinary ones. */
const unhandwritten = (s: string) =>
  Array.from(s, (c) => {
    const n = c.codePointAt(0)!;
    if (n >= 0x1d4d0 && n < 0x1d4ea) return String.fromCharCode(65 + n - 0x1d4d0);
    if (n >= 0x1d4ea && n < 0x1d504) return String.fromCharCode(97 + n - 0x1d4ea);
    if (n >= 0x1d7ce && n < 0x1d7d8) return String.fromCharCode(48 + n - 0x1d7ce);
    return c;
  }).join("");

/** What staff typed in ordinary letters takes the write-up's lettering: a line in capitals is a heading, the rest slanted. Links stay as they are. */
export function inNewsLettering(text: string): string {
  return unhandwritten(text)
    .trim()
    .split("\n")
    .map((line) => {
      const isHeading = /[\u{1D5D4}-\u{1D607}]/u.test(line) || (/[A-Z]{2}/.test(line) && !/[a-z\u{1D608}-\u{1D63B}]/u.test(line));
      const style = isHeading ? heading : slanted;
      return line.split(/(https?:\/\/\S+|\bwww\.\S+)/).map((part, i) => (i % 2 ? part : style(part))).join("");
    })
    .join("\n");
}

const question = (groups: number) =>
  [
    `Should this be sent to all our partner groups (${groups} groups)?`,
    "*Tag this message* and reply with:",
    "*Y* for yes, send it",
    "*N* for no, don't send it",
    "*E* to edit it",
  ].join("\n\n");

/** "about" this long, to the nearest quarter of an hour once it's over an hour. */
export function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const quarters = Math.round(minutes / 15);
  const [h, m] = [Math.floor(quarters / 4), (quarters % 4) * 15];
  return `${h} hour${h === 1 ? "" : "s"}${m ? ` ${m} minutes` : ""}`;
}

export class PartnerNews {
  private state: PartnerNewsState | null;
  private running = false;

  constructor(
    private readonly io: {
      /** The sent message's id; null when it didn't go out. */
      send: (chatId: string, text: string) => Promise<string | null>;
      groups: () => Promise<Group[]>;
      ready: () => boolean;
      sleep?: (ms: number) => Promise<void>;
      now?: () => number;
    },
    private readonly store: PartnerNewsStore
  ) {
    this.state = store.load();
  }

  private save(s: PartnerNewsState): void {
    this.state = s;
    this.store.save(s);
  }

  /** Shows the write-up in the staff group and asks. */
  async propose(chatId: string, text: string): Promise<void> {
    if (this.state?.stage === "SENDING") throw new Error("another write-up is still being sent to the partner groups");
    const count = (await this.io.groups()).filter(isPartnerGroup).length;
    if (!count) throw new Error("no partner groups found");
    if (!(await this.io.send(chatId, text))) throw new Error("the write-up was not sent");
    const asked = await this.io.send(chatId, question(count));
    if (!asked) throw new Error("the question was not sent");
    const old = this.state ? [...this.state.old, ...this.state.tags].slice(-40) : [];
    this.save({ chatId, text, stage: "ASKED", tags: [asked], old, left: [], sent: 0, failed: [] });
  }

  /** null when the message isn't about the partner news. Decided at once, so two quick replies can't both count. */
  reply(chatId: string, msg: { id: string; text: string; quotedId: string | null }): Promise<void> | null {
    const s = this.state;
    if (!s || s.chatId !== chatId || !msg.quotedId) return null;
    const word = msg.text.trim().toLowerCase().replace(/[.!]+$/, "");
    const choice = /^y(?:es)?$/.test(word) ? "Y" : /^no?$/.test(word) ? "N" : /^e(?:dit)?$/.test(word) ? "E" : null;
    if (!s.tags.includes(msg.quotedId)) {
      return choice && s.old.includes(msg.quotedId) ? this.say("That question is closed. Please tag the latest one.") : null;
    }
    if (s.stage === "SENDING") {
      if (choice !== "N") return null;
      this.save({ ...s, stage: "DONE", tags: [], old: [...s.old, ...s.tags], left: [] });
      return this.say(`Stopped. It had already gone to ${s.sent} group${s.sent === 1 ? "" : "s"}.`);
    }
    if (s.stage === "DONE") return null;
    if (choice === "N") {
      this.save({ ...s, stage: "DONE", tags: [], old: [...s.old, ...s.tags] });
      return this.say("Okay, it will not be sent to the partner groups.");
    }
    if (choice === "E") {
      this.save({ ...s, stage: "EDITING", tags: [...s.tags, msg.id] });
      return this.askForEdit();
    }
    if (choice === "Y") {
      // While an edit is awaited, a Y could mean the old wording: they finish the edit, or say N.
      if (s.stage === "EDITING") return this.say("You chose E. Please tag your E with the corrected write-up first, or reply N to cancel.");
      this.save({ ...s, stage: "SENDING" });
      return this.begin();
    }
    if (s.stage !== "EDITING") return null;
    if (msg.text.trim().length < 40) return this.say("That is too short to be the write-up. Please copy the whole write-up, change what you want, and send it as a reply to your E.");
    this.save({ ...s, stage: "DONE", tags: [], old: [...s.old, ...s.tags] });
    return this.propose(chatId, inNewsLettering(msg.text)).catch(async (err) => {
      this.save(s); // the same edit can be sent again
      console.error("[partner-news] edited write-up not posted:", err);
      await this.say("I couldn't post the edited write-up. Please send it again.");
    });
  }

  /** Goes on after a restart or a reconnection. */
  resume(): void {
    if (this.state?.stage === "SENDING") void this.run().catch((err) => console.error("[partner-news] sending stopped:", err));
  }

  private async say(text: string): Promise<void> {
    if (this.state) await this.io.send(this.state.chatId, text);
  }

  private async askForEdit(): Promise<void> {
    const note = await this.io.send(this.state!.chatId, "Copy the whole write-up above, change what you want, then tag your *E* and send it back.\n\nI will post the new one and ask again.");
    if (note && this.state?.stage === "EDITING") this.save({ ...this.state, tags: [...this.state.tags, note] });
  }

  private async begin(): Promise<void> {
    let left: Group[];
    try {
      left = (await this.io.groups()).filter(isPartnerGroup);
      if (!left.length) throw new Error("no partner groups found");
    } catch (err) {
      if (this.state?.stage === "SENDING") this.save({ ...this.state, stage: "ASKED" });
      console.error("[partner-news] couldn't list the groups:", err);
      return this.say("I couldn't get the list of groups, so nothing was sent. Please tag the question with Y again.");
    }
    if (this.state?.stage !== "SENDING") return;
    this.save({ ...this.state, left });
    const note = await this.io.send(this.state.chatId, `Sending to ${left.length} partner groups, one at a time, 10 groups every 30 minutes. It takes about ${duration((left.length - 1) * GAP_MS)}.\n\nTo stop it, tag this message and reply *N*.`);
    if (note && this.state.stage === "SENDING") this.save({ ...this.state, tags: [...this.state.tags, note] });
    await this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const sleep = this.io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const now = this.io.now ?? Date.now;
    try {
      while (this.state?.stage === "SENDING" && this.state.left.length) {
        if (!this.io.ready()) {
          await sleep(NOT_READY_MS);
          continue;
        }
        const wait = (this.state.lastAt ?? 0) + GAP_MS - now();
        if (wait > 0) {
          await sleep(wait);
          continue; // it may have been stopped meanwhile
        }
        const [group, ...left] = this.state.left as [Group, ...Group[]];
        // Off the list before it is sent: after a crash a group may miss it, but never gets it twice.
        this.save({ ...this.state, left, lastAt: now() });
        const id = await this.io.send(group.id, this.state.text).catch((err) => {
          console.error(`[partner-news] ${group.id}:`, err);
          return null;
        });
        this.save({ ...this.state, ...(id ? { sent: this.state.sent + 1 } : { failed: [...this.state.failed, group.name.trim()] }) });
      }
      const s = this.state;
      if (s?.stage !== "SENDING") return;
      this.save({ ...s, stage: "DONE", tags: [], old: [...s.old, ...s.tags] });
      await this.say(`Done. It was sent to ${s.sent} partner group${s.sent === 1 ? "" : "s"}.${s.failed.length ? `\n\nNot sent to:\n${s.failed.join("\n")}` : ""}`);
    } finally {
      this.running = false;
    }
  }
}
