import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

// Short links for the news stories (TDIS, 2026-12-28): www.tdislogistics.agency/n/k7p2wq
// opens the newspaper's page. Kept in app_config, one row a link, 90 days. Only
// the news route makes them, so nobody can hide another address behind the site.

const MODULE = "news-link";
const KEEP_MS = 90 * 86_400_000;
export const SHORT_BASE = "https://www.tdislogistics.agency/n/";
const LETTERS = "23456789abcdefghjkmnpqrstuvwxyz"; // no 0/o, 1/l/i

export interface LinkStore {
  get(code: string): Promise<{ url: string; createdAt: Date } | null>;
  add(code: string, url: string): Promise<void>;
  clear(before: Date): Promise<void>;
}

const where = (key: string) => ({ module_key: { module: MODULE, key } });
export const dbLinks: LinkStore = {
  async get(key) {
    const row = await prisma.appConfig.findUnique({ where: where(key) });
    return row && { url: row.value, createdAt: row.createdAt };
  },
  // Sent again: its 90 days start again.
  add: async (key, url) => void (await prisma.appConfig.upsert({ where: where(key), create: { module: MODULE, key, value: url }, update: { value: url, createdAt: new Date() } })),
  clear: async (before) => void (await prisma.appConfig.deleteMany({ where: { module: MODULE, createdAt: { lt: before } } })),
};

const isWeb = (url: string) => /^https?:\/\/[^\s]+$/i.test(url);

/** The same address always gets the same code; longer only when another story has it. */
function codeOf(url: string, length: number): string {
  return Array.from(createHash("sha256").update(url).digest().subarray(0, length), (b) => LETTERS[b % LETTERS.length]).join("");
}

/** The short link, or the full one when it can't be saved or wouldn't be shorter. */
export async function shortLink(url: string, store: LinkStore = dbLinks): Promise<string> {
  if (!isWeb(url) || url.length <= SHORT_BASE.length + 6) return url;
  try {
    for (const length of [6, 8, 10]) {
      const code = codeOf(url, length);
      const taken = await store.get(code);
      if (taken && taken.url !== url) continue;
      await store.add(code, url);
      return SHORT_BASE + code;
    }
  } catch (err) {
    console.warn("[aviation-news] link not shortened:", err instanceof Error ? err.message : err);
  }
  return url;
}

export async function clearOldLinks(store: LinkStore = dbLinks, now = Date.now()): Promise<void> {
  await store.clear(new Date(now - KEEP_MS)).catch((err) => console.warn("[aviation-news] old links not cleared:", err));
}

/** Where a code leads, or null (unknown, or older than 90 days). */
export async function openLink(code: string, store: LinkStore = dbLinks, now = Date.now()): Promise<string | null> {
  const key = code.trim().toLowerCase();
  if (!/^[2-9a-z]{6,10}$/.test(key)) return null;
  const row = await store.get(key);
  return row && isWeb(row.url) && now - row.createdAt.getTime() < KEEP_MS ? row.url : null;
}
