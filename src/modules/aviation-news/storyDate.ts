import { headlineKey, NIGERIAN, parseFeed, type NewsStory } from "./aviationNews";

// The day a story was really published (TDIS, 2026-12-31). Google News gives
// old articles today's date: on 31 December the 8 AM news told stories of 8, 14
// and 22 December as new. So a feed's date is never trusted alone:
//   1. the date on the newspaper's own page, or in its address;
//   2. when the page can't be read (some papers refuse robots), the oldest copy
//      of the same headline that a news search finds;
//   3. otherwise the date is not known, and the story is left out.

const UA = { "user-agent": "Mozilla/5.0" };
const PAGE_MS = 9_000;
const PAGE_CHARS = 1_500_000;
const AT_ONCE = 12;
const DAY_MS = 86_400_000;
const COPY_DAYS = 45; // the same words months ago are another event ("bird strike grounds aircraft")

type Get = typeof fetch;

const iso = (text: string | undefined): string | null => {
  const at = Date.parse((text ?? "").trim());
  return isNaN(at) || at < Date.parse("2000-01-01") ? null : new Date(at).toISOString();
};

/** The publication date in the page's own data. Never the date it was modified. */
export function pageDate(html: string): string | null {
  for (const [meta] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/(?:property|name|itemprop)\s*=\s*["']?(?:article:published_time|og:published_time|datePublished|parsely-pub-date)\b/i.test(meta)) continue;
    const at = iso(/\bcontent\s*=\s*["']([^"']+)["']/i.exec(meta)?.[1]);
    if (at) return at;
  }
  return iso(/"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1]);
}

/** ".../2026/12/08/..." in the address: midday, as the hour is not known. */
export function addressDate(url: string, now: number): string | null {
  const m = /\/(20\d\d)\/(\d{1,2})\/(\d{1,2})(?:\/|$)/.exec(url);
  const at = m && iso(`${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}T12:00:00Z`);
  return at && new Date(Math.min(Date.parse(at), now)).toISOString();
}

const ABROAD = /\b(?:london|manchester|gatwick|heathrow|jeddah|madinah|dubai|doha|istanbul|johannesburg|accra|douala|abidjan|dakar|nairobi|cairo|paris|amsterdam|frankfurt|atlanta|houston|new york|toronto|mumbai|delhi|guangzhou)\b/gi;
const NAMES = new RegExp(NIGERIAN.source, "gi");
const FILLER = new Set("the and for with from after over into has have its his her their nigeria nigerian nigerias airline airlines flight flights".split(" "));
const names = (t: string) => new Set([...(t.match(NAMES) ?? []), ...(t.match(ABROAD) ?? [])].map((n) => n.toLowerCase()).filter((n) => !/^(?:nigeria|naira)/.test(n)));
const words = (t: string) => new Set(headlineKey(t.replace(/['’‘]/g, "")).split(" ").filter((w) => w.length > 2 && !FILLER.has(w)));

/** One story in two papers: nearly the same words, and the same airlines and places. */
export function sameStory(a: string, b: string): boolean {
  if (headlineKey(a) === headlineKey(b)) return true;
  const [na, nb] = [names(a), names(b)];
  if (na.size !== nb.size || [...na].some((n) => !nb.has(n))) return false;
  const [wa, wb] = [words(a), words(b)];
  const common = [...wa].filter((w) => wb.has(w)).length;
  return common >= 3 && common / Math.max(wa.size, wb.size) >= 0.6;
}

const isGoogle = (url: string) => url.startsWith("https://news.google.com/");
// "LEADERSHIP Newspapers" and "Leadership" are one paper; Daily Trust and Daily Post are two.
const paper = (s: NewsStory) => headlineKey(s.source).replace(/\b(?:the|newspapers?|news|nigeria|ng|com|online)\b/g, " ").replace(/\s+/g, " ").trim();

/** The oldest copy's date, or null when only Google's own item says when. */
export function oldestCopy(story: NewsStory, found: NewsStory[], now: number): string | null {
  const copies = found
    .filter((s) => {
      const age = now - Date.parse(s.publishedAt);
      return age > -60 * 60_000 && age < COPY_DAYS * DAY_MS && sameStory(story.title, s.title);
    })
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const oldest = copies[0];
  if (!oldest) return null;
  // An older copy settles it. A new one only when it isn't the same Google item again.
  const known = copies.some((s) => !isGoogle(s.url) || paper(s) !== paper(story)) || now - Date.parse(oldest.publishedAt) > 2 * DAY_MS;
  return known ? oldest.publishedAt : null;
}

async function read(url: string, get: Get, init: RequestInit = {}): Promise<string | null> {
  try {
    const res = await get(url, { ...init, headers: { ...UA, ...init.headers }, signal: AbortSignal.timeout(PAGE_MS), cache: "no-store" });
    return res.ok ? (await res.text()).slice(0, PAGE_CHARS) : null;
  } catch {
    return null;
  }
}

/** The newspaper's address behind a Google News link, or null. */
export async function paperUrl(url: string, get: Get = fetch): Promise<string | null> {
  if (!isGoogle(url)) return url;
  const id = new URL(url).pathname.split("/").pop();
  const page = await read(`https://news.google.com/rss/articles/${id}`, get);
  const sign = /data-n-a-sg="([^"]+)"/.exec(page ?? "")?.[1];
  const at = Number(/data-n-a-ts="(\d+)"/.exec(page ?? "")?.[1]);
  if (!sign || !at) return null;
  const ask = JSON.stringify(["garturlreq", [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, at, sign]);
  const answer = await read("https://news.google.com/_/DotsSplashUi/data/batchexecute", get, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: `f.req=${encodeURIComponent(JSON.stringify([[["Fbv4je", ask, null, "generic"]]]))}`,
  });
  return /https?:\/\/(?!news\.google\.)[^"\\\s]+/.exec(answer ?? "")?.[0] ?? null;
}

async function search(title: string, get: Get): Promise<NewsStory[]> {
  const q = encodeURIComponent(title.replace(/[^\p{L}\p{N}\s]+/gu, " ").trim());
  const answers = await Promise.all([read(`https://www.bing.com/news/search?q=${q}&format=rss&mkt=en-GB`, get), read(`https://news.google.com/rss/search?q=${q}&hl=en-NG&gl=NG&ceid=NG:en`, get)]);
  return answers.flatMap((xml) => (xml ? parseFeed(xml) : []));
}

/** The story with its real date and, when found, the paper's own link; null when the date can't be confirmed. */
export async function datedStory(story: NewsStory, now = Date.now(), get: Get = fetch): Promise<NewsStory | null> {
  const url = await paperUrl(story.url, get);
  const page = url && (await read(url, get));
  const own = (page && pageDate(page)) || (url && addressDate(url, now));
  const publishedAt = own || oldestCopy(story, [...(isGoogle(story.url) ? [] : [story]), ...(await search(story.title, get))], now);
  return publishedAt ? { ...story, url: url ?? story.url, publishedAt } : null;
}

/** Every story whose date is confirmed in the time given. */
export async function datedStories(stories: NewsStory[], budgetMs: number, one = (s: NewsStory) => datedStory(s)): Promise<NewsStory[]> {
  const out: (NewsStory | null)[] = stories.map(() => null);
  let next = 0;
  let over = false;
  const worker = async () => {
    while (!over && next < stories.length) {
      const i = next++;
      out[i] = await one(stories[i]!).catch(() => null);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((done) => (timer = setTimeout(() => ((over = true), done()), budgetMs)));
  await Promise.race([Promise.all(Array.from({ length: AT_ONCE }, worker)), limit]);
  clearTimeout(timer);
  const known = out.flatMap((s) => (s ? [s] : []));
  // Not one date out of many: the checks are not working. An error makes the bot
  // try again, instead of telling staff that there is no news today.
  if (!known.length && stories.length >= 5) throw new Error("No story's publication date could be checked");
  return known;
}
