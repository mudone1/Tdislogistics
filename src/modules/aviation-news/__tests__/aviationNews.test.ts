import { freshStories, isAccident, newsMessage, parseFeed, readPicks, urgentStories, withAccidents, type NewsStory } from "../aviationNews";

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
  const story = (title: string): NewsStory => ({ title, url: "https://paper.example/x", source: "P", publishedAt: "2026-12-26T09:00:00.000Z", summary: "" });
  it("knows an accident from other news", () => {
    for (const t of ["Owerri plane crash: XEJet refuses to name victims", "Four Killed As XEJet-Operated Aircraft Crashes Near Owerri Airport", "Air Peace plane skids off runway in Port Harcourt", "4 confirmed dead on air crash near Owerri Airport"]) expect(isAccident(t)).toBe(true);
    for (const t of ["Air Peace begins Kano flights", "Flight fares crash after Christmas", "Sosoliso plane crash: 21 years after, families mourn", "NCAA denies plane crash in Kano", "Enugu Air Begins Flight To London"]) expect(isAccident(t)).toBe(false);
  });
  it("adds an accident the AI left out, once, and first", () => {
    const route = story("Air Peace gets Manchester approval");
    const both = story("XEJet aircraft crashes near Owerri airport");
    const owerri = story("Owerri plane crash: FAAN gives figures");
    const all = [owerri, both, route];
    const picked = [{ ...route, meaning: "m" }];
    expect(withAccidents(picked, all, []).map((p) => p.title)).toEqual([owerri.title, route.title]);
    expect(withAccidents([...picked, { ...both, meaning: "ai" }], all, []).map((p) => p.meaning)).toEqual(["ai", "m"]);
    // Sent yesterday under the airline's name: Owerri is the same accident.
    expect(withAccidents(picked, all, ["XEJet plane crash kills four"])).toEqual(picked);
    expect(withAccidents([], [story("Plane crashes in Kano"), { ...story("Four hurt as aircraft crashes in Kano"), source: "Q" }], ["XEJet plane crash kills four"])).toHaveLength(1);
    const five = Array.from({ length: 5 }, (_, i) => ({ ...story(`News ${i}`), meaning: "m" }));
    expect(withAccidents(five, all, [])).toHaveLength(5);
  });
  it("leaves room for other news after a big crash", () => {
    const many = Array.from({ length: 70 }, (_, i) => story(`Plane crash in Kano, report ${i}`));
    const list = freshStories([...many, story("Air Peace gets Manchester approval")], [], NOW);
    expect(list).toHaveLength(21);
    expect(list.at(-1)!.title).toBe("Air Peace gets Manchester approval");
  });
  it("keeps only what may be urgent, without follow-ups of an accident already sent", () => {
    const crash = story("XEJet aircraft crashes near Owerri airport");
    const follow = story("Owerri crash: victims named");
    const strike = story("Aviation unions begin strike at Lagos airport");
    const all = [crash, follow, strike, story("Air Peace gets Manchester approval")];
    expect(urgentStories(all, [], NOW)).toEqual([crash, follow, strike]);
    expect(urgentStories(all, ["XEJet plane crash kills four"], NOW)).toEqual([strike]);
    expect(urgentStories(all, [], NOW + 2 * 86_400_000)).toEqual([]);
  });
  it("one paper with the wrong place is not a second crash; two papers are", () => {
    const by = (source: string, title: string): NewsStory => ({ ...story(title), source, url: "https://" + source + ".example/x" });
    const wrong = by("a", "Four crew members killed in a plane crash near Lagos Nigeria");
    const owerri = [by("b", "XEJet plane crashes near Owerri airport"), by("c", "Owerri plane crash: FAAN gives figures")];
    const told = ["FAAN discloses number of people killed in Owerri plane crash"];
    expect(urgentStories([wrong, ...owerri], told, NOW)).toEqual([]);
    expect(withAccidents([{ ...wrong, meaning: "ai" }], [wrong, ...owerri], told)).toEqual([]);
    expect(withAccidents([], [wrong, ...owerri], []).map((p) => p.source)).toEqual(["b"]);
    const lagos = [wrong, by("d", "Aircraft crashes in Lagos")];
    expect(urgentStories([...lagos, ...owerri], told, NOW)).toEqual(lagos);
    expect(urgentStories([wrong], [], NOW)).toEqual([wrong]); // the first report of any crash goes out at once
  });
});
