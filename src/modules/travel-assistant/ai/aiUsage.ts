import { randomUUID } from "node:crypto";
import { prisma } from "../../airline-connectors/storage/prismaClient";

// What the paid AI (Gemini) is used for each day, a daily limit on ordinary
// pictures, and a warning to the control room before it is reached (TDIS,
// 2026-12-30: the credit meant for a month was gone in nine days).
//
// Every answered Gemini request is one small app_config row ("2026-12-30:<id>"),
// so requests at the same moment never overwrite each other. Relative imports
// only: connector-service posts the morning summary from here.
//
// The limit is for pictures nobody asked about. "X", "R", "open tkt", typed
// requests and booking pictures are always read.

const USAGE = "ai-usage";
const SETTINGS = "ai-settings";
const LIMIT_KEY = "picture-limit";
const KEEP_DAYS = 8;
export const DEFAULT_LIMIT = 300;
export const LIMIT_MIN = 20;
export const LIMIT_MAX = 2000;
const WARN_AT = 0.8;
const CREDIT_USD = 30; // the monthly top-up
const CONTROL_ROOM = "120363429076598802@g.us";

/** picture: an ordinary chat picture (counts towards the limit); vision: a picture someone asked about; text: typed. */
export type AiUse = "picture" | "vision" | "text";

export interface AiCall {
  use: AiUse;
  cost: number; // USD, worked out from the tokens
}

/** Google's token counts on an answer. */
export interface GeminiUsage {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}

/** USD per million tokens (ai.google.dev/gemini-api/docs/pricing, read 2026-12-30). Flash doubles on 1 Jan 2027. */
function priceOf(model: string, at: Date): { input: number; cached: number; output: number } {
  if (/lite/i.test(model)) return { input: 0.3, cached: 0.03, output: 2.5 };
  return at < new Date("2027-01-01T00:00:00Z") ? { input: 0.75, cached: 0.075, output: 3.75 } : { input: 1.5, cached: 0.15, output: 7.5 };
}

export function costOf(model: string, usage: GeminiUsage, at = new Date()): number {
  const price = priceOf(model, at);
  const cached = usage.cachedContentTokenCount ?? 0;
  const fresh = Math.max(0, (usage.promptTokenCount ?? 0) - cached);
  const output = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  return (fresh * price.input + cached * price.cached + output * price.output) / 1_000_000;
}

/** Lagos is UTC+1 all year. */
export const lagosDay = (at: Date): string => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);

export interface UsageStore {
  add(key: string, value: string): Promise<void>;
  day(day: string): Promise<string[]>;
  clear(before: Date): Promise<void>;
  getLimit(): Promise<string | null>;
  setLimit(value: string): Promise<void>;
  /** Queued once per key, sent to the control room by the bot. */
  tell(key: string, text: string): Promise<void>;
}

const limitWhere = { module_key: { module: SETTINGS, key: LIMIT_KEY } };
export const dbUsage: UsageStore = {
  add: async (key, value) => void (await prisma.appConfig.create({ data: { module: USAGE, key, value } })),
  day: async (day) => (await prisma.appConfig.findMany({ where: { module: USAGE, key: { startsWith: `${day}:` } }, select: { value: true } })).map((r) => r.value),
  clear: async (before) => void (await prisma.appConfig.deleteMany({ where: { module: USAGE, createdAt: { lt: before } } })),
  getLimit: async () => (await prisma.appConfig.findUnique({ where: limitWhere, select: { value: true } }))?.value ?? null,
  setLimit: async (value) => void (await prisma.appConfig.upsert({ where: limitWhere, create: { module: SETTINGS, key: LIMIT_KEY, value }, update: { value } })),
  tell: async (key, text) =>
    void (await prisma.waOutbox.createMany({
      data: [{ channelId: "second", chatJid: CONTROL_ROOM, workflow: "GENERAL", payload: { kind: "text", text }, dedupeKey: key, priority: 5 }],
      skipDuplicates: true,
    })),
};

export interface DayUsage {
  pictures: number;
  asked: number;
  typed: number;
  cost: number;
}

export async function usageOf(day: string, store: UsageStore = dbUsage): Promise<DayUsage> {
  const total: DayUsage = { pictures: 0, asked: 0, typed: 0, cost: 0 };
  for (const raw of await store.day(day)) {
    try {
      const call = JSON.parse(raw) as AiCall;
      if (call.use === "picture") total.pictures++;
      else if (call.use === "vision") total.asked++;
      else total.typed++;
      total.cost += Number(call.cost) || 0;
    } catch {
      // not a usage row
    }
  }
  return total;
}

export async function pictureLimit(store: UsageStore = dbUsage): Promise<number> {
  const n = Number(await store.getLimit());
  return Number.isInteger(n) && n >= LIMIT_MIN && n <= LIMIT_MAX ? n : DEFAULT_LIMIT;
}

export class DailyLimitReached extends Error {
  constructor() {
    super("Today's limit of AI picture reads is reached");
    this.name = "DailyLimitReached";
  }
}

/** False once today's pictures reach the limit. When it can't be checked, the picture is read. */
export async function pictureAllowed(store: UsageStore = dbUsage, now = new Date()): Promise<boolean> {
  try {
    const [used, limit] = await Promise.all([usageOf(lagosDay(now), store), pictureLimit(store)]);
    return used.pictures < limit;
  } catch (err) {
    console.error("[ai-usage] limit not checked, reading anyway:", err);
    return true;
  }
}

/** Keeps one answered request, and warns the control room at 80% and at the limit. Never throws. */
export async function recordAiCall(use: AiUse, model: string, usage: GeminiUsage, store: UsageStore = dbUsage, now = new Date()): Promise<void> {
  try {
    const day = lagosDay(now);
    const call: AiCall = { use, cost: costOf(model, usage, now) };
    await store.add(`${day}:${randomUUID()}`, JSON.stringify(call));
    if (use !== "picture") return;
    const [used, limit] = await Promise.all([usageOf(day, store), pictureLimit(store)]);
    if (used.pictures >= limit) await store.tell(`ai-limit-${day}-${limit}`, limitText(used, limit));
    else if (used.pictures >= Math.ceil(limit * WARN_AT)) await store.tell(`ai-warning-${day}-${limit}`, warningText(used, limit));
  } catch (err) {
    console.error("[ai-usage] request not counted:", err);
  }
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const more = (limit: number) => Math.min(LIMIT_MAX, limit + 100);

export const warningText = (u: DayUsage, limit: number): string =>
  `⚠️ *AI picture limit is close*\n\n${u.pictures} of ${limit} pictures read today. Estimated cost so far: ${usd(u.cost)}.\n\nAt ${limit} the bot stops reading ordinary pictures until midnight.\n\nTo allow more today, send: ai limit ${more(limit)}`;

export const limitText = (u: DayUsage, limit: number): string =>
  `⛔ *AI picture limit reached*\n\n${u.pictures} pictures read today. Estimated cost: ${usd(u.cost)}.\n\nUntil midnight, IDs are read only with X, and tickets you post are not recorded as issued.\n\nTo carry on now, send: ai limit ${more(limit)}`;

/** One day's figures. `full`: a finished day, so it also says how long the credit lasts at this rate. */
export function usageText(title: string, u: DayUsage, limit: number, full: boolean): string {
  const lines = [`🤖 *${title}*`, "", `Ordinary pictures: ${u.pictures} of ${limit}`, `Pictures staff asked about: ${u.asked}`, `Typed messages: ${u.typed}`, "", `Estimated cost: ${usd(u.cost)}`];
  if (full && u.cost >= 0.01) lines.push(`At this rate ${usd(CREDIT_USD).replace(".00", "")} lasts about ${Math.max(1, Math.floor(CREDIT_USD / u.cost))} days`);
  return lines.join("\n");
}

const niceDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** Every morning: yesterday's use to the control room. Nothing when the AI wasn't used. */
export async function postDailyUsage(store: UsageStore = dbUsage, now = new Date()): Promise<boolean> {
  const day = lagosDay(new Date(now.getTime() - 86_400_000));
  const [used, limit] = await Promise.all([usageOf(day, store), pictureLimit(store)]);
  await store.clear(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  if (used.pictures + used.asked + used.typed === 0) return false;
  await store.tell(`ai-usage-${day}`, usageText(`AI use, ${niceDay(day)}`, used, limit, true));
  return true;
}

/** "ai usage" and "ai limit 400" from the control room. */
export async function usageCommand(limit: number | null, store: UsageStore = dbUsage, now = new Date()): Promise<string> {
  if (limit !== null) {
    if (!Number.isInteger(limit) || limit < LIMIT_MIN || limit > LIMIT_MAX) return `The daily limit must be a number from ${LIMIT_MIN} to ${LIMIT_MAX}. Nothing was changed.`;
    await store.setLimit(String(limit));
  }
  const [used, current] = await Promise.all([usageOf(lagosDay(now), store), pictureLimit(store)]);
  return usageText(limit === null ? "AI use today" : `Daily limit is now ${current} pictures`, used, current, false);
}
