import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { internalKey } from "./internalKey";

// The daily Nigerian aviation news (TDIS, 2026-12-26), sent to the Innovations
// group for all staff (since 2026-12-28; privately to the boss before). Off unless
// AVIATION_NEWS_NUMBER (digits, 2348012345678) is set on the service: the
// number is never in the code. WhatsApp refuses a first message to a bare
// number, so the boss sends "news" to the bot once; that chat is kept, and
// "news" also fetches the latest at any time.

export interface NewsState {
  chatId: string | null;
  lastDay: string | null; // Lagos day already handled
  seen: string[]; // headlines already sent to the group, and a "CRASH | ..." record for each crash
  sentOn?: Record<string, string>; // the Lagos day each headline was sent
  asked?: string[]; // headlines the boss got privately: the group still gets them
}
export interface NewsStore {
  load(): NewsState;
  save(s: NewsState): void;
}
/** A story as the website found it: what the news video is made from. */
export interface NewsStoryData {
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  summary: string;
  meaning: string;
}
export type FetchNews = (seen: string[], urgent?: boolean, looked?: string[]) => Promise<{ message: string | null; titles: string[]; looked?: string[]; stories?: NewsStoryData[] }>;

const FROM_HOUR = 8; // 8 AM Lagos; after a restart it still goes out until the evening
const TO_HOUR = 20;
const CHECK_EVERY_MS = 10 * 60_000;
const TRIES_A_DAY = 3;
const KEEP_DAYS = 14; // a story is not sent again for 14 days (the boss, 2026-12-31)
const KEEP_HEADLINES = 400; // only a limit on the file; 14 days are far fewer
const KEEP_CRASHES = 60;
const KEEP_LOOKED = 400;
// Only a plane crash doesn't wait for 8 AM (the boss, 2026-12-30), and each
// crash is sent once: looked for day and night, on every second check.
const ALERT_EVERY_MS = 19 * 60_000;
const ALERTS_A_DAY = 8;

const isCrashRecord = (t: string) => t.startsWith("CRASH |");
/** The headlines of the last 14 days, and the last crash records however many headlines came after them. */
const kept = (list: string[], sentOn: Record<string, string>, today: string): string[] => {
  const from = new Date(Date.parse(today) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  return [...list.filter(isCrashRecord).slice(-KEEP_CRASHES), ...list.filter((t) => !isCrashRecord(t) && (sentOn[t] ?? today) >= from).slice(-KEEP_HEADLINES)];
};

export const isNewsCommand = (text: string) => /^\s*(?:aviation\s+)?news\s*(?:please|pls|now)?\s*[.!?]*\s*$/i.test(text);

export function newsNumber(): string | null {
  const digits = (process.env.AVIATION_NEWS_NUMBER ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits : null;
}

export function fileNewsStore(file = join(process.env.AUTH_DIR || "auth_info", "aviation-news.json")): NewsStore {
  return {
    load() {
      try {
        const s = JSON.parse(readFileSync(file, "utf8")) as Partial<NewsState>;
        return { chatId: s.chatId ?? null, lastDay: s.lastDay ?? null, seen: Array.isArray(s.seen) ? s.seen : [], asked: Array.isArray(s.asked) ? s.asked : [], sentOn: s.sentOn && typeof s.sentOn === "object" ? s.sentOn : {} };
      } catch {
        return { chatId: null, lastDay: null, seen: [] };
      }
    },
    save(s) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(s));
    },
  };
}

export function fetchNews(baseUrl: string): FetchNews {
  return async (seen, urgent = false, looked = []) => {
    const res = await fetch(`${baseUrl}/api/assistant/aviation-news`, {
      method: "POST",
      headers: { "content-type": "application/json", ...internalKey() },
      body: JSON.stringify({ seen, urgent, looked }),
      signal: AbortSignal.timeout(125_000),
    });
    const body = (await res.json().catch(() => null)) as { message?: string | null; titles?: string[]; looked?: string[]; urgent?: boolean; stories?: NewsStoryData[]; error?: string } | null;
    if (!res.ok || !body) throw new Error(body?.error || `HTTP ${res.status}`);
    // A website older than the alerts answers with the whole daily news.
    if (urgent && body.urgent !== true) return { message: null, titles: [] };
    return { message: body.message ?? null, titles: body.titles ?? [], looked: body.looked ?? [], stories: Array.isArray(body.stories) ? body.stories : [] };
  };
}

export class AviationNews {
  private busy = false;
  private tries = { day: "", n: 0 };
  private alerts = { day: "", n: 0, checkedAt: 0 };
  private looked: string[] = []; // crash headlines already judged since the start
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly io: {
      number: () => string | null;
      /** Where the daily news goes. */
      group: string;
      ready: () => boolean; // connected, and not paused
      /** false when the message didn't go out. */
      send: (chatId: string, text: string) => Promise<boolean>;
      fetch: FetchNews;
      /** After the daily news reached the group: its stories, for the video. */
      sentDaily?: (day: string, stories: NewsStoryData[]) => void;
      now?: () => Date;
    },
    private readonly store: NewsStore
  ) {}

  start(): void {
    if (this.timer) return;
    console.log(`[aviation-news] ${this.io.number() ? `on, daily from ${FROM_HOUR}:00 Lagos${this.store.load().chatId ? "" : ' (waiting for the first "news" message)'}` : "off (AVIATION_NEWS_NUMBER not set)"}`);
    this.timer = setInterval(() => void this.tick(), CHECK_EVERY_MS);
    this.timer.unref?.();
  }

  /** Whether one of the sender's ids is the boss's number, or the chat is the one already kept. */
  isBoss(chatId: string, senderIds: (string | null | undefined)[]): boolean {
    const number = this.io.number();
    if (!number) return false;
    const numbers = senderIds.filter((id): id is string => !!id && /@s\.whatsapp\.net$/.test(id)).map((id) => id.split(/[:@]/)[0]);
    return numbers.length ? numbers.includes(number) : this.store.load().chatId === chatId;
  }

  /** Who "news" answers: the boss in private, and anyone in the staff group. Customer groups never. */
  answers(chatId: string, senderIds: (string | null | undefined)[]): boolean {
    if (chatId.endsWith("@g.us")) return chatId === this.io.group && !!this.io.number();
    return this.isBoss(chatId, senderIds);
  }

  /** "news" from the boss: keeps the chat and sends the latest now. */
  async asked(chatId: string): Promise<void> {
    const privately = chatId !== this.io.group;
    if (privately) this.store.save({ ...this.store.load(), chatId });
    if (this.busy) return;
    this.busy = true;
    try {
      await this.io.send(chatId, "Checking the latest Nigerian aviation news. One moment.");
      if (!(await this.deliver(chatId, privately))) await this.io.send(chatId, "There is no new aviation news since the last one I sent.");
    } catch (err) {
      console.error("[aviation-news] asked for, failed:", err);
      await this.io.send(chatId, "I couldn't get the aviation news just now. Please send news again in a few minutes.").catch(() => {});
    } finally {
      this.busy = false;
    }
  }

  /** Every check: the daily news when it is due, and any new plane crash. */
  async tick(): Promise<void> {
    await this.daily();
    await this.alert();
  }

  private async alert(): Promise<void> {
    const now = (this.io.now?.() ?? new Date()).getTime();
    const day = new Date(now + 60 * 60_000).toISOString().slice(0, 10);
    if (this.alerts.day !== day) this.alerts = { ...this.alerts, day, n: 0 };
    if (this.busy || !this.io.number() || !this.store.load().chatId || !this.io.ready()) return;
    if (this.alerts.n >= ALERTS_A_DAY || now - this.alerts.checkedAt < ALERT_EVERY_MS) return;
    this.alerts.checkedAt = now;
    this.busy = true;
    try {
      if (await this.deliver(this.io.group, false, true)) {
        this.alerts.n++;
        console.log("[aviation-news] plane crash sent");
      }
    } catch (err) {
      this.alerts.checkedAt = 0; // again on the next check, in 10 minutes
      console.error("[aviation-news] check for a plane crash failed:", err);
    } finally {
      this.busy = false;
    }
  }

  private async daily(): Promise<void> {
    const lagos = new Date((this.io.now?.() ?? new Date()).getTime() + 60 * 60_000); // UTC+1, no summer time
    const day = lagos.toISOString().slice(0, 10);
    const hour = lagos.getUTCHours();
    const { chatId, lastDay } = this.store.load();
    if (this.busy || !this.io.number() || !chatId || lastDay === day || hour < FROM_HOUR || hour >= TO_HOUR || !this.io.ready()) return;
    if (this.tries.day !== day) this.tries = { day, n: 0 };
    if (this.tries.n >= TRIES_A_DAY) return;
    this.tries.n++;
    this.busy = true;
    try {
      let stories: NewsStoryData[] = [];
      const sent = await this.deliver(this.io.group, false, false, (s) => void (stories = s));
      this.store.save({ ...this.store.load(), lastDay: day });
      console.log(`[aviation-news] ${day}: ${sent ? "sent" : "nothing new"}`);
      try {
        if (sent && stories.length) this.io.sentDaily?.(day, stories);
      } catch (err) {
        console.error("[aviation-news] the video could not be asked for:", err); // the text has gone out
      }
    } catch (err) {
      console.error(`[aviation-news] ${day}: try ${this.tries.n} failed:`, err);
    } finally {
      this.busy = false;
    }
  }

  private async deliver(chatId: string, privately = false, urgent = false, sent: (stories: NewsStoryData[]) => void = () => {}): Promise<boolean> {
    const today = new Date((this.io.now?.() ?? new Date()).getTime() + 60 * 60_000).toISOString().slice(0, 10); // Lagos
    const before = this.store.load();
    const { message, titles, looked = [], stories = [] } = await this.io.fetch(kept(privately ? [...before.seen, ...(before.asked ?? [])] : before.seen, before.sentOn ?? {}, today), urgent, urgent ? this.looked : []);
    const judged = () => void (this.looked = [...this.looked, ...looked].slice(-KEEP_LOOKED));
    if (!message) {
      judged();
      return false;
    }
    if (!(await this.io.send(chatId, message))) throw new Error("the message was not sent");
    sent(stories);
    judged();
    const s = this.store.load();
    const list = privately ? "asked" : "seen";
    // Headlines kept before the days were noted count from today.
    const sentOn: Record<string, string> = Object.fromEntries([...s.seen, ...(s.asked ?? [])].map((t) => [t, s.sentOn?.[t] ?? today]));
    for (const t of titles) sentOn[t] = today;
    const next = { ...s, [list]: kept([...(s[list] ?? []), ...titles], sentOn, today) };
    const still = new Set([...next.seen, ...(next.asked ?? [])].filter((t) => !isCrashRecord(t)));
    this.store.save({ ...next, sentOn: Object.fromEntries(Object.entries(sentOn).filter(([t]) => still.has(t))) });
    return true;
  }
}
