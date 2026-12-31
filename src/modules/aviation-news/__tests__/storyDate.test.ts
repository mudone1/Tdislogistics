import type { NewsStory } from "../aviationNews";
import { addressDate, datedStories, datedStory, oldestCopy, pageDate, sameStory } from "../storyDate";

const NOW = Date.parse("2026-12-31T07:00:00Z");
const GOOGLE = "https://news.google.com/rss/articles/abc?oc=5";
const story = (title: string, publishedAt: string, source = "Paper One", url = GOOGLE): NewsStory => ({ title, source, url, publishedAt, summary: "" });
const item = (s: NewsStory) => `<item><title>${s.title}</title><link>${s.url}</link><pubDate>${new Date(s.publishedAt).toUTCString()}</pubDate><News:Source>${s.source}</News:Source><source>${s.source}</source></item>`;

/** A web where only the listed addresses answer. */
const web = (pages: Record<string, string>) =>
  (async (url: string) => {
    const key = Object.keys(pages).find((k) => String(url).startsWith(k));
    return key ? new Response(pages[key]) : new Response("no", { status: 403 });
  }) as unknown as typeof fetch;
const link = { "https://news.google.com/rss/articles/": '<c data-n-a-sg="s" data-n-a-ts="1">', "https://news.google.com/_/": '[\\"garturlres\\",\\"https://paper.example/story\\",1]' };

describe("a story's real date", () => {
  it("reads the date of publication, not of a change", () => {
    expect(pageDate('<meta property="article:modified_time" content="2026-12-31T05:00:00Z"/><meta content="2026-12-08T09:00:00+01:00" property="article:published_time">')).toBe("2026-12-08T08:00:00.000Z");
    expect(pageDate('<script>{"dateModified":"2026-12-31","datePublished": "2026-12-11T10:00:00Z"}</script>')).toBe("2026-12-11T10:00:00.000Z");
    expect(pageDate('<meta property="article:published_time" content="yesterday">')).toBeNull();
    expect(addressDate("https://paper.example/index.php/2026/12/08/kano", NOW)).toBe("2026-12-08T12:00:00.000Z");
    expect(addressDate("https://paper.example/2026/12/31/kano", NOW)).toBe("2026-12-31T07:00:00.000Z");
    expect(addressDate("https://paper.example/2026/12/kano", NOW)).toBeNull();
  });
  it("knows the same story in another paper from a similar one", () => {
    expect(sameStory("UK Suspends Enugu Air’s London Flights Days After Launch", "U.K. Suspends Enugu Air London Flights Days After International Launch")).toBe(true);
    expect(sameStory("United Nigeria Airlines Begins Direct Kano-Owerri Flights", "United Nigeria Airlines begins direct Jos-Owerri flights")).toBe(false);
    expect(sameStory("Enugu Air Begins Flight To London", "Enugu Air begins flight to Douala, Cameroon")).toBe(false);
    expect(sameStory("Bird strike grounds Air Peace aircraft in Kano", "Bird strike grounds Arik aircraft in Kano")).toBe(false);
  });
  it("trusts the paper's page over Google's date, and keeps the paper's link", async () => {
    const s = await datedStory(story("Kano route opens", "2026-12-31T02:00:00Z"), NOW, web({ ...link, "https://paper.example/story": '<meta property="article:published_time" content="2026-12-08T09:00:00Z">' }));
    expect(s).toMatchObject({ publishedAt: "2026-12-08T09:00:00.000Z", url: "https://paper.example/story" });
  });
  it("takes the oldest copy when the paper refuses, and leaves the story out when nothing confirms it", async () => {
    const s = story("Green Africa Targets More Passengers, Slashes Air Fares", "2026-12-31T00:10:00Z");
    const old = { ...s, publishedAt: "2026-12-21T22:51:00Z", url: "https://paper.example/a" };
    expect(await datedStory(s, NOW, web({ ...link, "https://www.bing.com/": item(old), "https://news.google.com/rss/search": item(s) }))).toMatchObject({ publishedAt: "2026-12-21T22:51:00.000Z" });
    expect(await datedStory(s, NOW, web({ ...link, "https://news.google.com/rss/search": item(s) }))).toBeNull(); // only Google's own item
    expect(await datedStory(s, NOW, web({}))).toBeNull();
  });
  it("accepts a new story another paper also has, and forgets the same words of months ago", () => {
    const s = story("Bird strike grounds Air Peace aircraft in Kano", "2026-12-30T12:00:00Z");
    const other = story(s.title, "2026-12-30T11:00:00.000Z", "Paper Two");
    expect(oldestCopy(s, [s, other], NOW)).toBe(other.publishedAt);
    expect(oldestCopy({ ...s, source: "LEADERSHIP Newspapers" }, [story(s.title, "2026-12-30T11:00:00.000Z", "Leadership")], NOW)).toBeNull();
    expect(oldestCopy(s, [s, other, story(s.title, "2026-06-01T00:00:00.000Z")], NOW)).toBe(other.publishedAt);
  });
  it("stops at the time limit, and fails when no date at all could be checked", async () => {
    const many = Array.from({ length: 5 }, (_, i) => story(`S${i}`, "2026-12-31T00:00:00Z"));
    expect(await datedStories(many, 50, (s) => (s.title === "S1" ? Promise.resolve(s) : new Promise(() => {})))).toEqual([many[1]]);
    await expect(datedStories(many, 1000, async () => null)).rejects.toThrow("publication date");
    expect(await datedStories(many.slice(0, 2), 1000, async () => null)).toEqual([]);
  });
});
