import { freshStories, newsMessage, parseFeed, readPicks, type NewsStory } from "../aviationNews";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const bing = `<rss><item><title>Airline A plans Kano &amp; Jeddah</title><link>http://www.bing.com/news/apiclick.aspx?ref=x&amp;url=https%3a%2f%2fpaper.example%2fkano&amp;c=1</link><description>Three weekly flights &lt;b&gt;planned&lt;/b&gt;</description><pubDate>Fri, 25 Dec 2026 11:00:00 GMT</pubDate><News:Source>The Paper</News:Source></item></rss>`;
const google = `<rss><item><title>Airline A plans Kano, Jeddah! - The Other</title><link>https://news.google.com/rss/articles/abc?oc=5</link><pubDate>Fri, 25 Dec 2026 09:00:00 GMT</pubDate><description>&lt;a&gt;x&lt;/a&gt;</description><source url="https://other.example">The Other</source></item></rss>`;

describe("aviation news", () => {
  it("reads both feeds, with the paper's own link", () => {
    expect(parseFeed(bing)[0]).toMatchObject({ title: "Airline A plans Kano & Jeddah", url: "https://paper.example/kano", source: "The Paper", summary: "Three weekly flights planned" });
    expect(parseFeed(google)[0]).toMatchObject({ title: "Airline A plans Kano, Jeddah!", source: "The Other", summary: "" });
    expect(parseFeed("<html>blocked</html>")).toEqual([]);
  });
  it("drops repeats, old stories and what was already sent", () => {
    const [b] = parseFeed(bing) as [NewsStory];
    const [g] = parseFeed(google) as [NewsStory];
    expect(freshStories([g, b], [], NOW)).toEqual([b]);
    expect(freshStories([b], ["AIRLINE A PLANS KANO  JEDDAH"], NOW)).toEqual([]);
    expect(freshStories([{ ...b, publishedAt: "2026-12-24T00:00:00.000Z" }], [], NOW)).toEqual([]);
  });
  it("takes only stories on the list, and headline and link from the paper", () => {
    const stories = parseFeed(bing);
    const picks = readPicks('```json\n{"picks":[{"story":1,"meaning":"New route ✈️ to sell."},{"story":1,"meaning":"again"},{"story":9,"meaning":"made up"}]}\n```', stories);
    expect(picks).toHaveLength(1);
    const text = newsMessage(picks, new Date(NOW));
    expect(text).toContain("https://paper.example/kano");
    expect(text).toContain("New route to sell.");
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(() => readPicks("sorry", stories)).toThrow();
    expect(readPicks('{"picks":[]}', stories)).toEqual([]);
  });
});
