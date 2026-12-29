// What people are saying now: a starting list of slang, the owner's own
// additions ("helper slang ..."), and the day's Nigerian headlines.

export const STARTING_SLANG = [
  "rage bait = saying something only to make people angry",
  "no cap = no lie",
  "aura / minus aura = cool points gained or lost",
  "delulu = happily unrealistic",
  "it's giving = it looks or feels like",
  "wahala = trouble",
  "sapa = being broke",
  "japa = leaving the country",
  "omo = wow",
  "abeg = please",
  "e choke = it is too much, in a good way",
  "no gree for anybody = stand your ground",
];

const FEED = "https://news.google.com/rss?hl=en-NG&gl=NG&ceid=NG:en";
const REFRESH_MS = 3 * 60 * 60_000;

function plain(s: string): string {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

export function readHeadlines(xml: string, max = 12): string[] {
  return [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].slice(0, max).map((m) => plain(m[1]).slice(0, 160));
}

let headlines: string[] = [];
let checkedAt = 0;

/** Today's headlines. A failed read keeps the last ones: drafts never wait on the news. */
export async function todaysHeadlines(now = Date.now()): Promise<string[]> {
  if (now - checkedAt < REFRESH_MS) return headlines;
  checkedAt = now;
  try {
    const res = await fetch(FEED, { signal: AbortSignal.timeout(6_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const fresh = readHeadlines(await res.text());
    if (fresh.length) headlines = fresh;
  } catch (err) {
    console.warn("[trends] headlines not read:", err instanceof Error ? err.message : err);
  }
  return headlines;
}
