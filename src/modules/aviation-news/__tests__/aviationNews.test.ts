import { crashStories, freshStories, isCrash, newsMessage, parseFeed, readCrashes, readPicks, type NewsStory } from "../aviationNews";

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
    expect(freshStories([{ ...b, publishedAt: "2026-12-24T11:59:00.000Z" }], [], NOW)).toEqual([]); // 48 hours
    expect(freshStories([{ ...b, publishedAt: "2026-12-24T12:01:00.000Z" }], [], NOW)).toHaveLength(1);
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
  it("knows a crash from other news", () => {
    for (const t of ["Owerri plane crash: XEJet refuses to name victims", "Four Killed As XEJet-Operated Aircraft Crashes Near Owerri Airport", "Passenger plane crashes in Peru, 40 feared dead", "Boeing 737 crashes on landing"]) expect(isCrash(t)).toBe(true);
    for (const t of ["Air Peace begins Kano flights", "Flight fares crash after Christmas", "Sosoliso plane crash: 21 years after, families mourn", "NCAA denies plane crash in Kano", "Air Peace plane skids off runway"]) expect(isCrash(t)).toBe(false);
  });
  it("keeps the 8 AM news to Nigeria, without crash follow-ups", () => {
    const keep = ["Air Peace gets Manchester approval", "Emirates adds second Lagos flight", "XEJet suspends scheduled flights after Owerri crash", "FAAN closes runway", "Air Peace plane skids off runway in Port Harcourt"];
    const drop = ["Srinagar airport suspends night flights over snow", "Heathrow strike begins", "Owerri plane crash: black box recovered", "Lone survivor of Owerri tragedy still in ICU", "Enugu Air condoles with XEJet"];
    expect(freshStories([...keep, ...drop].map(story), [], NOW).map((s) => s.title).sort()).toEqual([...keep].sort());
  });

  // 10 days after the crash at Owerri, which was sent before the records began.
  const LATER = Date.parse("2027-01-08T12:00:00Z");
  const now = (title: string): NewsStory => ({ ...story(title), publishedAt: "2027-01-08T09:00:00.000Z" });
  const ai = (...crashes: object[]) => JSON.stringify({ crashes: crashes.map((c, i) => ({ story: i + 1, deaths: true, airline_plane: true, what: "It crashed.", ...c })) });
  const read = (seen: string[], ...crashes: object[]) => readCrashes(ai(...crashes), crashes.map((_, i) => now(`Plane crash ${i}`)), seen, LATER).map((c) => c.record);

  it("looks at a crash anywhere in the world, but not at small ones without deaths, old headlines or the Owerri crash", () => {
    const peru = now("Passenger plane crashes in Peru");
    const small = now("Pilot survives small plane crash in Canton Township");
    const kano = now("Plane crashes in Kano");
    const follow = [now("Owerri plane crash: four victims named"), now("XEJet plane crash kills four"), now("XE Jet plane crash: tributes")];
    expect(crashStories([peru, small, kano, ...follow], [], [], LATER)).toEqual([peru, kano]);
    expect(crashStories([peru, kano], [], [peru.title], LATER)).toEqual([kano]);
    expect(crashStories([peru], [], [], LATER + 2 * 86_400_000)).toEqual([]);
  });
  it("sends one crash once, whatever the paper calls it", () => {
    const [first] = read([], { airline: "LATAM", place: "Cusco", country: "Peru" });
    expect(first).toBe("CRASH | 2027-01-08 | LATAM | Cusco | Peru");
    expect(read([first!], { airline: "LATAM Airlines", place: "Lima", country: "Peru" })).toEqual([]);
    expect(read([first!], { airline: "", place: "near Cusco airport", country: "Peru" })).toEqual([]);
    expect(read([first!], { airline: "", place: "", country: "Peru" })).toEqual([]);
    // two papers' reports in one answer
    expect(read([], { airline: "LATAM", place: "Cusco", country: "Peru" }, { airline: "", place: "Cusco", country: "Peru" })).toHaveLength(1);
    expect(read([], { airline: "", place: "", country: "Nigeria" })).toEqual([]); // 10 days after Owerri
    // the AI names the Owerri crash again, or one paper puts it near Lagos
    expect(read([], { airline: "XEJet", place: "Lagos", country: "Nigeria" })).toEqual([]);
    expect(read(["CRASH | 2027-01-07 | Air Peace | Kano | Nigeria"], { airline: "", place: "Lagos", country: "Nigeria" })).toEqual([]);
  });
  it("sends another airline's crash", () => {
    const told = ["CRASH | 2027-01-07 | LATAM | Cusco | Peru"];
    expect(read(told, { airline: "Air Peace", place: "Kano", country: "Nigeria" })).toHaveLength(1);
    expect(read(told, { airline: "Sky Peru", place: "Lima", country: "Peru" })).toHaveLength(1);
    expect(read([], { airline: "Air Peace", place: "Owerri", country: "Nigeria" })).toHaveLength(1);
  });
  it("leaves out a small plane abroad without deaths, and what is not on the list", () => {
    expect(read([], { place: "Canton, Michigan", country: "USA", deaths: false, airline_plane: false })).toEqual([]);
    expect(read([], { place: "Canton, Michigan", country: "USA", airline_plane: false })).toHaveLength(1);
    expect(read([], { place: "Kano", country: "Nigeria", deaths: false, airline_plane: false })).toHaveLength(1);
    expect(readCrashes(ai({ story: 9, country: "Peru" }), [now("x")], [], LATER)).toEqual([]);
    expect(() => readCrashes("sorry", [], [], LATER)).toThrow();
    const text = newsMessage(readCrashes(ai({ country: "Peru" }), [now("Plane crashes in Peru")], [], LATER), new Date(LATER), true);
    expect(text).toContain("*Plane crashes in Peru*");
    expect(text).not.toContain("CRASH |");
  });
});
