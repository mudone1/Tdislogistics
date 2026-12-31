import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { NewsStoryData } from "./aviationNews";
import { internalKey } from "./internalKey";

// The morning's aviation news as a short video (TDIS, 2026-12-31), for the
// boss's private chat ONLY: never a group, never a customer. The text to the
// Innovations group has already gone out and does not depend on it.
//
// The website writes the words (/api/assistant/aviation-video), the news-video
// service on Railway makes the film, and this file waits and sends it. Off
// until NEWS_VIDEO_URL is set on the service.

export interface VideoJob {
  day: string; // Lagos
  stories: NewsStoryData[];
  tries: number;
  done: boolean;
}
export interface VideoStore {
  load(): VideoJob | null;
  save(j: VideoJob): void;
}
type VideoPayload = { kind: "video"; buffer: Buffer; caption: string } | { kind: "text"; text: string };

const TRIES = 2; // once more after a failure
const CHECK_EVERY_MS = 5 * 60_000;
const MAX_BYTES = 15 * 1024 * 1024;

export const newsVideoUrl = (): string | null => (process.env.NEWS_VIDEO_URL ?? "").trim().replace(/\/+$/, "") || null;

/** One person's chat: not a group, a channel, a broadcast or the status page. */
export const isPrivateChat = (chatId: string | null): chatId is string => !!chatId && /^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(chatId);

export function fileVideoStore(file = join(process.env.AUTH_DIR || "auth_info", "aviation-news-video.json")): VideoStore {
  return {
    load() {
      try {
        const j = JSON.parse(readFileSync(file, "utf8")) as Partial<VideoJob>;
        return typeof j.day === "string" && Array.isArray(j.stories) ? { day: j.day, stories: j.stories, tries: Number(j.tries) || 0, done: j.done === true } : null;
      } catch {
        return null;
      }
    },
    save(j) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(j));
    },
  };
}

/** Words from the website, then the film from the news-video service, which makes one at a time. */
export function makeVideo(site: string, opts: { waitMs?: number; limitMs?: number; get?: typeof fetch } = {}) {
  const { waitMs = 5_000, limitMs = 14 * 60_000, get = fetch } = opts;
  const call = async (url: string, body?: unknown, timeout = 20_000): Promise<Response> => {
    const res = await get(url, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...internalKey() }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`${new URL(url).pathname}: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return res;
  };
  return async (service: string, stories: NewsStoryData[]): Promise<Buffer> => {
    const { script } = (await (await call(`${site}/api/assistant/aviation-video`, { stories }, 125_000)).json()) as { script: unknown };
    const { id } = (await (await call(`${service}/videos`, { script })).json()) as { id: string };
    const until = Date.now() + limitMs;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, waitMs));
      const state = (await (await call(`${service}/videos/${id}`)).json()) as { state: string; error?: string };
      if (state.state === "failed") throw new Error(state.error || "the video could not be made");
      if (state.state !== "ready") continue;
      const buffer = Buffer.from(await (await call(`${service}/videos/${id}/file`, undefined, 60_000)).arrayBuffer());
      if (buffer.length > MAX_BYTES || buffer.toString("latin1", 4, 8) !== "ftyp") throw new Error(`not a usable video (${buffer.length} bytes)`);
      return buffer;
    }
    throw new Error("the video took too long");
  };
}

export class NewsVideo {
  private busy = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly io: {
      url: () => string | null;
      /** The boss's private chat, saved when "news" was first sent. */
      chat: () => string | null;
      ready: () => boolean;
      send: (chatId: string, payload: VideoPayload) => Promise<boolean>;
      make: (service: string, stories: NewsStoryData[]) => Promise<Buffer>;
      now?: () => Date;
    },
    private readonly store: VideoStore
  ) {}

  start(): void {
    if (this.timer) return;
    console.log(`[news-video] ${this.io.url() ? "on" : "off (NEWS_VIDEO_URL not set)"}`);
    this.timer = setInterval(() => void this.tick(), CHECK_EVERY_MS);
    this.timer.unref?.();
    if (this.io.url()) setTimeout(() => void this.check().then((said) => console.log(`[news-video] check: ${said}`)), 20_000).unref?.();
  }

  /** For the log after a start: would tomorrow's video get through? */
  async check(get: typeof fetch = fetch): Promise<string> {
    const service = this.io.url();
    if (!service) return "off";
    const answers = await get(`${service}/internal/health`, { signal: AbortSignal.timeout(15_000) }).then((res) => res.ok, () => false);
    return `video service ${answers ? "reached" : "NOT reached"}, private chat ${isPrivateChat(this.io.chat()) ? "saved" : "NOT saved"}`;
  }

  /** The stories of the text just sent. Kept in a file, so a restart does not lose the day's video. */
  add(day: string, stories: NewsStoryData[]): void {
    this.store.save({ day, stories, tries: 0, done: false });
    void this.tick();
  }

  async tick(): Promise<void> {
    const service = this.io.url();
    const job = this.store.load();
    const today = new Date((this.io.now?.() ?? new Date()).getTime() + 60 * 60_000).toISOString().slice(0, 10); // Lagos
    if (this.busy || !service || !job || job.done || job.day !== today || !this.io.ready()) return;
    const chat = this.io.chat();
    if (!isPrivateChat(chat)) {
      console.warn("[news-video] no private chat to send to");
      return;
    }
    if (job.tries >= TRIES) return this.giveUp(job, chat); // stopped by a restart during the last try
    this.busy = true;
    const now = { ...job, tries: job.tries + 1 };
    this.store.save(now);
    try {
      const buffer = await this.io.make(service, job.stories);
      if (!(await this.sendPrivately(chat, { kind: "video", buffer, caption: "TDIS aviation news check. Please look at it before sharing." }))) throw new Error("the video was not sent");
      this.store.save({ ...now, done: true });
      console.log(`[news-video] ${job.day}: sent privately (${(buffer.length / 1048576).toFixed(1)} MB)`);
    } catch (err) {
      console.error(`[news-video] ${job.day}: try ${now.tries} failed:`, err);
      if (now.tries >= TRIES) await this.giveUp(now, chat);
    } finally {
      this.busy = false;
    }
  }

  private async giveUp(job: VideoJob, chat: string): Promise<void> {
    this.store.save({ ...job, done: true });
    await this.sendPrivately(chat, { kind: "text", text: "Today's news video could not be made. The news text went to the Innovations group as usual." }).catch((err) => console.error("[news-video] could not say so:", err));
  }

  /** The only way out of this file: checked again right before sending. */
  private async sendPrivately(chatId: string, payload: VideoPayload): Promise<boolean> {
    if (!isPrivateChat(chatId)) throw new Error("the news video goes to a private chat only");
    return this.io.send(chatId, payload);
  }
}
