import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Auction countdown (TDIS, 2026-12-31). Staff set a closing time in the
// control room; the bot sends animated stickers to the customer group 5, 4, 3,
// 2 and 1 minutes before it, and "ended" at closing time. It only sends
// stickers: it never reads, accepts, rejects or judges a bid.
//
// Every send is worked out from the closing time and looked up once a second,
// so nothing drifts. A sticker is written down as "sending" before it goes
// out: after a crash the bot can't know whether it arrived, so it is never
// sent again and the control room is told.

export const STEPS = [5, 4, 3, 2, 1, 0] as const; // minutes before closing; 0 = ended
export type Step = (typeof STEPS)[number];

const MINUTE_MS = 60_000;
const LATE_MS = 15_000; // a minute sticker later than this would be wrong
const ENDED_LATE_MS = 30 * MINUTE_MS; // "ended" is worth sending until then
const CONFIRM_MS = 5 * MINUTE_MS;
const FORGET_MS = 30 * MINUTE_MS; // how long a "yes" to an expired question is explained
const RETRY_MS = 2_000;
const SEND_LIMIT_MS = 20_000;
const TEST_GAP_MS = 4_000;
const TICK_MS = 1_000;

export const stickerFile = (step: Step) => `TDIS-Auction-sticker-${step === 0 ? "ended" : `${step}-min`}.webp`;
const stickerName = (step: Step) => (step === 0 ? '"ended"' : `${step} minute${step === 1 ? "" : "s"}`);

export interface Group {
  id: string;
  name: string;
}
type StepState = "sending" | "sent" | "skipped" | "failed" | "unsure";
export interface Countdown {
  id: string;
  group: Group;
  closesAt: number;
  by: string;
  steps: Partial<Record<Step, StepState>>;
  tries: Partial<Record<Step, number>>;
}
interface Question {
  senderId: string;
  senderName: string;
  group: Group;
  closesAt: number;
  askedAt: number;
  messageId: string | null;
}
export interface AuctionState {
  countdowns: Countdown[];
  questions: Question[];
  notes: string[]; // for the control room, when it can be told
}
export interface AuctionStore {
  load(): AuctionState;
  save(s: AuctionState): void;
}

export const AUCTION_FILE = "auction-countdown.json";
export function fileAuctionStore(file = join(process.env.AUTH_DIR || "auth_info", AUCTION_FILE)): AuctionStore {
  return {
    load() {
      try {
        const s = JSON.parse(readFileSync(file, "utf8")) as Partial<AuctionState>;
        return { countdowns: s.countdowns ?? [], questions: s.questions ?? [], notes: s.notes ?? [] };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[auction] saved countdowns couldn't be read:", err);
        return { countdowns: [], questions: [], notes: [] };
      }
    },
    save(s) {
      mkdirSync(dirname(file), { recursive: true });
      // Written beside it and swapped in, so a crash never leaves half a file.
      writeFileSync(`${file}.tmp`, JSON.stringify(s));
      renameSync(`${file}.tmp`, file);
    },
  };
}

/** An animated WebP: RIFF/WEBP with an extended header whose animation bit is set. */
export function isAnimatedWebp(b: Buffer): boolean {
  return b.length > 21 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 16) === "WEBPVP8X" && (b[20]! & 0x02) !== 0;
}

/** The sticker files exactly as they are: re-encoding could lose the animation. */
export function readSticker(step: Step, dir = join(process.cwd(), "assets", "auction-stickers")): Buffer {
  const b = readFileSync(join(dir, stickerFile(step)));
  if (!isAnimatedWebp(b)) throw new Error(`${stickerFile(step)} is not an animated sticker`);
  return b;
}

/** Thrown by send when it is certain that nothing went out because it was no longer wanted. */
export class NoLongerWanted extends Error {}

// ─── Lagos time (UTC+1, no summer time), whatever the server's timezone ──

const LAGOS_MS = 60 * MINUTE_MS;
export function lagosToday(hour: number, minute: number, now: number): number {
  const d = new Date(now + LAGOS_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute) - LAGOS_MS;
}
export function clock(at: number): string {
  const d = new Date(at + LAGOS_MS);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const dayName = (at: number) => new Date(at + LAGOS_MS).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// ─── reading the commands ────────────────────────────────────────────────

export type AuctionCommand =
  | { kind: "status" | "test" | "help" }
  | { kind: "cancel"; name: string }
  | { kind: "schedule"; hour: number; minute: number; name: string }
  | { kind: "unclear_time"; said: string };

/** null when it isn't an auction command: "auction is tonight" is ordinary chat. */
export function parseAuctionCommand(text: string): AuctionCommand | null {
  const rest = /^\s*(?:@\S+\s+)?auction(?:\s+([\s\S]*))?$/i.exec(text)?.[1]?.replace(/\s+/g, " ").trim();
  if (rest === undefined) return /^\s*(?:@\S+\s+)?auction\s*$/i.test(text) ? { kind: "help" } : null;
  if (!rest) return { kind: "help" };
  if (/^status[.!?]*$/i.test(rest)) return { kind: "status" };
  if (/^test[.!?]*$/i.test(rest)) return { kind: "test" };
  const cancel = /^cancel\b\s*(.*)$/i.exec(rest);
  if (cancel) return { kind: "cancel", name: cancel[1]! };
  if (!/^\d/.test(rest)) return null;

  const half = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*([ap])\.?m\.?(?=\s|$)\s*(.*)$/i.exec(rest);
  if (half) {
    const hour = Number(half[1]);
    const minute = Number(half[2] ?? 0);
    if (hour >= 1 && hour <= 12 && minute < 60) return { kind: "schedule", hour: (hour % 12) + (/p/i.test(half[3]!) ? 12 : 0), minute, name: half[4]! };
    return { kind: "unclear_time", said: rest.slice(0, rest.length - half[4]!.length).trim() };
  }
  // 18:30 can only be the evening; 6:30 could be either.
  const full = /^(\d{1,2})[:.](\d{2})(?=\s|$)\s*(.*)$/.exec(rest);
  if (full) {
    const hour = Number(full[1]);
    const minute = Number(full[2]);
    if ((hour >= 13 || full[1] === "00") && hour < 24 && minute < 60) return { kind: "schedule", hour, minute, name: full[3]! };
  }
  return { kind: "unclear_time", said: rest.split(" ")[0]! };
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
/** The one with exactly this name, otherwise every one whose name contains it. */
export function matching<T>(items: T[], nameOf: (t: T) => string, said: string): T[] {
  const want = plain(said);
  if (!want) return [];
  const exact = items.filter((i) => plain(nameOf(i)) === want);
  return exact.length ? exact : items.filter((i) => plain(nameOf(i)).includes(want));
}

const HELP = [
  "*AUCTION COUNTDOWN*",
  "*auction 6:30pm group name*\nstart a countdown",
  "*auction status*\nsee the countdowns",
  "*auction cancel group name*\nstop one",
  "*auction test*\nsend all six stickers to the owner's private chat",
].join("\n\n");

export interface AuctionMessage {
  chatId: string;
  text: string;
  senderId: string;
  senderName: string;
  quotedId: string | null;
}

export class AuctionCountdown {
  private state: AuctionState;
  private readonly busy = new Set<string>();
  private testing = false;
  private flushing = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly io: {
      /** The control room's chat: commands count nowhere else. */
      room: () => string;
      /** To the control room: the message's id, null when it didn't go out. */
      tell: (text: string) => Promise<string | null>;
      /** A sticker: null when it was held back and certainly not sent. wanted is asked again at the last moment. */
      sticker: (chatId: string, file: Buffer, wanted: () => boolean) => Promise<string | null>;
      /** The owner's private chat, where "auction test" shows the stickers; null when it isn't known yet. */
      testChat: () => string | null;
      /** Every group the number is in. */
      groups: () => Promise<Group[]>;
      isStaffGroup: (id: string) => boolean;
      /** Connected, and not paused. */
      ready: () => boolean;
      /** Other questions in the control room that a bare "yes" could answer. */
      othersWaiting: () => number;
      read?: (step: Step) => Buffer;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
      limitMs?: number;
    },
    private readonly store: AuctionStore
  ) {
    this.state = store.load();
    // The auction must never stop the bot: a full disk here would have kept it from starting.
    try {
      this.afterRestart();
    } catch (err) {
      console.error("[auction] saved countdowns couldn't be checked after the restart:", err);
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch((err) => console.error("[auction] check failed:", err)), TICK_MS);
    this.timer.unref?.();
  }

  private now(): number {
    return (this.io.now ?? Date.now)();
  }
  private sleep(ms: number): Promise<void> {
    return this.io.sleep ? this.io.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }
  private read(step: Step): Buffer {
    return (this.io.read ?? readSticker)(step);
  }
  /** Saved first: what isn't on disk hasn't happened. */
  private save(change: Partial<AuctionState>): void {
    const next = { ...this.state, ...change };
    this.store.save(next);
    this.state = next;
  }
  private change(id: string, how: (c: Countdown) => Countdown): void {
    this.save({ countdowns: this.state.countdowns.map((c) => (c.id === id ? how(c) : c)) });
  }
  private settle(id: string, step: Step, to: StepState | undefined): void {
    this.change(id, (c) => ({ ...c, steps: { ...c.steps, [step]: to } }));
  }
  private live(id: string): Countdown | undefined {
    return this.state.countdowns.find((c) => c.id === id);
  }

  /** The control room, now or as soon as it can be told. */
  private async say(text: string): Promise<string | null> {
    const id = await this.io.tell(text).catch((err) => {
      console.error("[auction] control room not told yet:", err);
      return null;
    });
    if (!id) this.save({ notes: [...this.state.notes, text].slice(-20) });
    return id;
  }
  private note(text: string): void {
    this.save({ notes: [...this.state.notes, text].slice(-20) });
  }

  /** A sticker that was on its way when the bot stopped may have arrived: never again. */
  private afterRestart(): void {
    for (const c of this.state.countdowns) {
      for (const step of STEPS) {
        if (c.steps[step] !== "sending") continue;
        this.settle(c.id, step, "unsure");
        this.note(`Auction countdown, *${c.group.name}*: the bot restarted while sending the ${stickerName(step)} sticker. It may not have arrived, and it will not be sent again. Please check the group.`);
      }
    }
  }

  // ─── the control room's messages ───────────────────────────────────────

  /** null when the message isn't about an auction, or isn't in the control room. */
  take(msg: AuctionMessage): Promise<void> | null {
    if (msg.chatId !== this.io.room()) return null;
    try {
      return this.handle(msg);
    } catch (err) {
      // The other messages behind this one must still be answered.
      console.error("[auction] message not handled:", err);
      return this.reply("Something went wrong with the auction countdown, so nothing was changed. Please try again.").catch(() => {});
    }
  }

  private handle(msg: AuctionMessage): Promise<void> | null {
    const command = parseAuctionCommand(msg.text);
    if (!command) return this.answer(msg);
    if (command.kind === "schedule") return this.ask(msg, command);
    if (command.kind === "cancel") return this.cancel(command.name);
    if (command.kind === "status") return this.reply(this.status());
    if (command.kind === "test") return this.test();
    if (command.kind === "unclear_time") return this.reply(`I'm not sure what time "${command.said}" is. Please add am or pm, for example *auction 6:30pm group name*.`);
    return this.reply(HELP);
  }

  private async reply(text: string): Promise<void> {
    await this.io.tell(text);
  }

  /** Which files are missing or not animated: a countdown must never start with one short. */
  private badStickers(): string[] {
    return STEPS.flatMap((step) => {
      try {
        this.read(step);
        return [];
      } catch (err) {
        console.error("[auction] sticker not usable:", err);
        return [stickerFile(step)];
      }
    });
  }

  private async ask(msg: AuctionMessage, { hour, minute, name }: { hour: number; minute: number; name: string }): Promise<void> {
    const closesAt = lagosToday(hour, minute, this.now());
    if (closesAt <= this.now()) return this.reply(`${clock(closesAt)} has already passed today. It is now ${clock(this.now())} in Lagos. Please send a new time.`);
    if (!name) return this.reply(`Which group? Please send the time and the group name together, for example *auction ${clock(closesAt).replace(" ", "").toLowerCase()} group name*.`);
    const bad = this.badStickers();
    if (bad.length) return this.reply(`I can't start a countdown. These sticker files are missing or not animated:\n${bad.join("\n")}`);

    let all: Group[];
    try {
      all = await this.io.groups();
    } catch (err) {
      console.error("[auction] couldn't list the groups:", err);
      return this.reply("I couldn't get the list of groups, so nothing was scheduled. Please try again.");
    }
    const found = matching(all.filter((g) => !this.io.isStaffGroup(g.id)), (g) => g.name, name);
    if (!found.length) {
      const ours = matching(all.filter((g) => this.io.isStaffGroup(g.id)), (g) => g.name, name).length > 0;
      return this.reply(ours ? `"${name}" is one of TDIS's own staff groups. Which customer group should I use?` : `I'm not in any group named "${name}". Which group should I use?`);
    }
    if (found.length > 1) {
      if (new Set(found.map((g) => plain(g.name))).size === 1) return this.reply(`${found.length} groups are named "${found[0]!.name.trim()}", so I can't tell which one you mean. Please rename one of them, then try again.`);
      const more = found.length > 15 ? `\nand ${found.length - 15} more` : "";
      return this.reply(`${found.length} groups match "${name}". Which one? Please send the command again with the full name:\n\n${found.slice(0, 15).map((g) => `• ${g.name.trim()}`).join("\n")}${more}`);
    }
    const group = { id: found[0]!.id, name: found[0]!.name.trim() };
    const running = this.state.countdowns.find((c) => c.group.id === group.id);
    if (running) return this.reply(alreadyRunning(running));

    // Kept before it is asked, so a quick "yes" is never missed. One question per person: the newest.
    const question: Question = { senderId: msg.senderId, senderName: msg.senderName, group, closesAt, askedAt: this.now(), messageId: null };
    this.save({ questions: [...this.state.questions.filter((q) => q.senderId !== msg.senderId && this.now() - q.askedAt < FORGET_MS), question] });
    const id = await this.io.tell(
      [
        "*AUCTION COUNTDOWN*",
        `Group: *${group.name}*\nCloses: *${clock(closesAt)}* today, ${dayName(closesAt)} (Lagos time)`,
        `${msg.senderName || "The person who asked"}, reply *yes* to start it, or *no* to leave it. Only you can confirm, within 5 minutes.`,
      ].join("\n\n")
    );
    this.save({ questions: this.state.questions.map((q) => (q === question ? { ...q, messageId: id } : q)) });
  }

  /** "yes" / "no". A bare "y" stays with the booking questions. */
  private answer(msg: AuctionMessage): Promise<void> | null {
    const word = /^\s*(yes|no)\s*[.!]*\s*$/i.exec(msg.text)?.[1]?.toLowerCase();
    if (!word) return null;
    const recent = this.state.questions.filter((q) => this.now() - q.askedAt < FORGET_MS);
    const tagged = msg.quotedId ? recent.find((q) => q.messageId === msg.quotedId) : undefined;
    if (msg.quotedId && !tagged) return null; // a reply to something else
    if (tagged && tagged.senderId !== msg.senderId) return this.reply(`Only ${tagged.senderName || "the person who asked"} can confirm this countdown. Nothing was scheduled.`);
    const q = tagged ?? recent.find((x) => x.senderId === msg.senderId);
    if (!q) return null;
    const expired = this.now() - q.askedAt > CONFIRM_MS;
    if (!tagged && this.io.othersWaiting() > 0) {
      return expired ? null : this.reply("More than one question is waiting for a yes or no. Please reply (swipe) on the one you are answering.");
    }

    this.save({ questions: this.state.questions.filter((x) => x !== q) });
    if (word === "no") return this.reply(`Okay, no countdown for *${q.group.name}*.`);
    if (expired) return this.reply("That question is more than 5 minutes old, so nothing was scheduled. Please send the command again.");
    if (q.closesAt <= this.now()) return this.reply(`${clock(q.closesAt)} has already passed, so nothing was scheduled. Please send a new time.`);
    const running = this.state.countdowns.find((c) => c.group.id === q.group.id);
    if (running) return this.reply(alreadyRunning(running));

    // Stickers whose moment has gone are left out quietly.
    const steps: Countdown["steps"] = {};
    for (const step of STEPS) if (step > 0 && this.now() - (q.closesAt - step * MINUTE_MS) > LATE_MS) steps[step] = "skipped";
    const countdown: Countdown = { id: `${q.group.id}:${q.closesAt}:${this.now()}`, group: q.group, closesAt: q.closesAt, by: q.senderName, steps, tries: {} };
    this.save({ countdowns: [...this.state.countdowns, countdown] });
    console.log(`[auction] ${q.group.id}: closes ${new Date(q.closesAt).toISOString()}, confirmed by ${q.senderId}`);
    return this.reply(`Scheduled. *${q.group.name}* closes at *${clock(q.closesAt)}*.\n\n${nextLine(countdown)}\n\nTo stop it: *auction cancel ${q.group.name}*`);
  }

  private async cancel(name: string): Promise<void> {
    const { countdowns } = this.state;
    if (!countdowns.length) return void (await this.say("No auction countdown is running."));
    const found = matching(countdowns, (c) => c.group.name, name);
    if (found.length !== 1) {
      const why = !name ? "Which one should I stop?" : found.length ? `${found.length} countdowns match "${name}". Which one should I stop?` : `No countdown is running for "${name}". These are running:`;
      return void (await this.say(`${why}\n\n${(found.length ? found : countdowns).map((c) => `• ${c.group.name}`).join("\n")}\n\nNothing was stopped.`));
    }
    const [c] = found as [Countdown];
    const sent = STEPS.filter((s) => c.steps[s] === "sent" || c.steps[s] === "sending" || c.steps[s] === "unsure").length;
    this.save({ countdowns: this.state.countdowns.filter((x) => x.id !== c.id) });
    console.log(`[auction] ${c.group.id}: cancelled`);
    await this.say(`Stopped the countdown for *${c.group.name}*. ${sent ? `${sent} sticker${sent === 1 ? " had" : "s had"} already gone out.` : "No sticker had gone out."}`);
  }

  private status(): string {
    const { countdowns } = this.state;
    if (!countdowns.length) return "No auction countdown is running.";
    return [
      "*AUCTION COUNTDOWNS*",
      ...[...countdowns].sort((a, b) => a.closesAt - b.closesAt).map((c) => `*${c.group.name}*\nCloses at ${clock(c.closesAt)}${c.by ? `, set by ${c.by}` : ""}\n${nextLine(c)}`),
    ].join("\n\n");
  }

  /** All six to the owner's private chat only, in order (TDIS, 2026-12-31). */
  private test(): Promise<void> {
    return this.showAll(this.io.testChat(), (text) => this.say(text));
  }

  /** "auction test" from the owner in private: answered there. The caller has checked who it is. */
  testInPrivate(chatId: string, answer: (text: string) => Promise<unknown>): Promise<void> {
    return this.showAll(chatId, answer);
  }

  private async showAll(chat: string | null, answer: (text: string) => Promise<unknown>): Promise<void> {
    if (this.testing) return void (await answer("The sticker test is already running."));
    if (!chat || chat.endsWith("@g.us")) return void (await answer("I don't have the owner's private chat yet. Please let the owner send *news* to me in a private chat once, then try *auction test* again."));
    this.testing = true;
    const failed: string[] = [];
    try {
      for (const [i, step] of STEPS.entries()) {
        if (i) await this.sleep(TEST_GAP_MS);
        try {
          if (!(await this.io.sticker(chat, this.read(step), () => true))) failed.push(stickerName(step));
        } catch (err) {
          console.error(`[auction] test: ${stickerFile(step)}:`, err);
          failed.push(stickerName(step));
        }
      }
    } finally {
      this.testing = false;
    }
    await answer(failed.length ? `Sticker test finished. These didn't go out: ${failed.join(", ")}.` : "Sticker test finished: all six were sent to the owner's private chat. Nothing went to any group.");
  }

  // ─── the sending ───────────────────────────────────────────────────────

  /** Once a second: sends what is due. Groups don't wait for each other. */
  async tick(): Promise<void> {
    await Promise.all([this.flush(), ...this.state.countdowns.map((c) => this.run(c.id))]);
  }

  private async flush(): Promise<void> {
    if (this.flushing || !this.state.notes.length || !this.io.ready()) return;
    this.flushing = true;
    try {
      while (this.state.notes.length) {
        const note = this.state.notes[0]!;
        if (!(await this.io.tell(note).catch(() => null))) return;
        const at = this.state.notes.indexOf(note);
        this.save({ notes: this.state.notes.filter((_, i) => i !== at) });
      }
    } finally {
      this.flushing = false;
    }
  }

  private async run(id: string): Promise<void> {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    try {
      const late: Step[] = [];
      for (const step of STEPS) {
        const c = this.live(id);
        if (!c) return; // cancelled
        if (c.steps[step] || !this.due(c, step)) continue;
        if (!this.onTime(c, step)) {
          this.settle(id, step, "skipped");
          late.push(step);
        } else if (this.io.ready()) await this.sendStep(c, step);
      }
      if (late.length) this.tellLate(id, late);
      const c = this.live(id);
      if (c?.steps[0]) this.save({ countdowns: this.state.countdowns.filter((x) => x.id !== id) });
    } finally {
      this.busy.delete(id);
    }
  }

  private due(c: Countdown, step: Step): boolean {
    return this.now() >= c.closesAt - step * MINUTE_MS;
  }
  private onTime(c: Countdown, step: Step): boolean {
    return this.now() - (c.closesAt - step * MINUTE_MS) <= (step === 0 ? ENDED_LATE_MS : LATE_MS);
  }

  private tellLate(id: string, late: Step[]): void {
    const c = this.live(id);
    if (!c) return;
    const minutes = late.filter((s) => s > 0);
    if (minutes.length) this.note(`Auction countdown, *${c.group.name}*: the ${minutes.join(", ")} minute sticker${minutes.length === 1 ? " was" : "s were"} not sent. ${minutes.length === 1 ? "It was" : "They were"} more than 15 seconds late (bot offline, paused, or WhatsApp not accepting it).`);
    if (late.includes(0)) this.note(`Auction countdown, *${c.group.name}*: the "ended" sticker was not sent. The bot could not send for 30 minutes after closing (${clock(c.closesAt)}). Please tell the group yourself.`);
  }

  private async sendStep(c: Countdown, step: Step): Promise<void> {
    const wanted = () => !!this.live(c.id) && this.onTime(c, step);
    for (;;) {
      const tries = (this.live(c.id)?.tries[step] ?? 0) + 1;
      let file: Buffer;
      try {
        file = this.read(step);
      } catch (err) {
        console.error("[auction] sticker not usable:", err);
        this.settle(c.id, step, "failed");
        return this.tellFailed(c, step);
      }
      this.change(c.id, (x) => ({ ...x, steps: { ...x.steps, [step]: "sending" }, tries: { ...x.tries, [step]: tries } }));

      const result = await this.attempt(c, file, wanted);
      if (!this.live(c.id)) return; // cancelled meanwhile
      if (result === "sent") return this.settle(c.id, step, "sent");
      if (result === "unsure") {
        this.settle(c.id, step, "unsure");
        return this.note(`Auction countdown, *${c.group.name}*: WhatsApp didn't confirm the ${stickerName(step)} sticker in time. It may not have arrived, and it will not be sent again. Please check the group.`);
      }
      if (result === "held") {
        // Paused or not wanted any more: certainly not sent, and not a failed try.
        return this.change(c.id, (x) => ({ ...x, steps: { ...x.steps, [step]: undefined }, tries: { ...x.tries, [step]: tries - 1 } }));
      }
      this.settle(c.id, step, undefined);
      if (tries < 2) await this.sleep(RETRY_MS);
      if (!this.live(c.id)) return;
      if (tries >= 2 || !this.onTime(c, step)) {
        this.settle(c.id, step, "failed");
        return this.tellFailed(c, step);
      }
      if (!this.io.ready()) return; // offline: the next check goes on from here
    }
  }

  private tellFailed(c: Countdown, step: Step): void {
    this.note(`Auction countdown, *${c.group.name}*: the ${stickerName(step)} sticker could not be sent.${step === 0 ? " Please tell the group that the auction has ended." : " The countdown goes on with the next one."}`);
  }

  private async attempt(c: Countdown, file: Buffer, wanted: () => boolean): Promise<"sent" | "held" | "failed" | "unsure"> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gaveUp = false;
    let released = false; // past the last check: from here it may have gone out
    try {
      const sending = this.io.sticker(c.group.id, file, () => (released = !gaveUp && wanted()));
      sending.catch(() => {}); // after the limit nobody waits for it
      const id = await Promise.race([
        sending,
        new Promise<"limit">((r) => {
          timer = setTimeout(() => r("limit"), this.io.limitMs ?? SEND_LIMIT_MS);
        }),
      ]);
      if (id === "limit") {
        gaveUp = true;
        return released ? "unsure" : "failed";
      }
      return id ? "sent" : "held";
    } catch (err) {
      if (err instanceof NoLongerWanted) return "held";
      console.error(`[auction] ${c.group.id}: sticker not sent:`, err);
      // A time-out while it was going out says nothing about whether it arrived.
      return released && /timed?[ -]?out/i.test(String(err)) ? "unsure" : "failed";
    } finally {
      clearTimeout(timer);
    }
  }
}

function alreadyRunning(c: Countdown): string {
  return `*${c.group.name}* already has a countdown, closing at ${clock(c.closesAt)}. Only one can run in a group. To change it, first send *auction cancel ${c.group.name}*.`;
}

function nextLine(c: Countdown): string {
  const next = STEPS.find((s) => !c.steps[s]);
  return next === undefined ? "Finishing now." : `Next sticker: ${stickerName(next)}, at ${clock(c.closesAt - next * MINUTE_MS)}`;
}
