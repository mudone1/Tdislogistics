import { checkStory, fromTitle, isGrave, shorten, videoScript, visualFrom, wrap, type VideoSource } from "../videoScript";

const src = (title: string, summary = ""): VideoSource => ({ title, summary, source: "Paper One" });
const ROUTE = src("Sample Air to start Lagos-Enugu flights on January 15", "The airline will fly daily with a fare of N150,000, about 30 per cent less.");
const good = { story: 1, headline: "Sample Air to fly Lagos to Enugu", detail: "Daily flights start on January 15", visual: "route_map", data: { from: "Lagos", to: "Enugu" } };

describe("lines", () => {
  it("wraps at whole words, or not at all", () => {
    expect(wrap("Sample Air to fly Lagos to Enugu", { lines: 2, chars: 23 })).toEqual(["Sample Air to fly Lagos", "to Enugu"]);
    expect(wrap("one two three four", { lines: 1, chars: 8 })).toBeNull();
    expect(wrap("Extraordinarilylongwordhere", { lines: 2, chars: 23 })).toBeNull();
  });
  it("shortens at a whole word and shows that it was cut", () => {
    const lines = shorten("NCAA suspends Air Peace flight attendants after an inspection in Lagos", { lines: 2, chars: 23 });
    expect(lines.every((l) => l.length <= 23)).toBe(true);
    expect(lines.join(" ")).toBe("NCAA suspends Air Peace flight attendants...");
  });
});

describe("checkStory", () => {
  it("takes a good answer", () => {
    expect(checkStory(good, ROUTE)).toMatchObject({ headline: ["Sample Air to fly Lagos", "to Enugu"], source: "Paper One", written: true, visual: { type: "route_map", from: { name: "Lagos" }, to: { name: "Enugu" } } });
  });
  it("shows the paper's name, not an address", () => {
    const shown = (source: string) => fromTitle({ ...ROUTE, source }).source;
    expect([shown("https://example.com/"), shown("Paper One on MSN"), shown("Paper One")]).toEqual(["example.com", "Paper One", "Paper One"]);
  });
  it.each([
    [{ detail: "Fares from N99,000 every day" }, /99000/],
    [{ detail: "Flights start on February 15" }, /February/],
    [{ detail: "It also flies to Kano" }, /Kano/],
    [{ detail: "Like rival Air Peace" }, /Air Peace/],
    [{ detail: "The plan was announced by Example Person" }, /Example/],
    [{ detail: "Tickets are now on sale" }, /booking/],
    [{ detail: "Seven flights a week" }, /7/],
    [{ headline: "Sample Air will start flying between Lagos and Enugu" }, /too long/],
    [{ headline: "" }, /missing/],
  ])("refuses %j", (over, why) => {
    expect(checkStory({ ...good, ...over }, ROUTE)).toMatch(why);
  });
  it("does not call a route new unless the paper does", () => {
    const s = src("Sample Air adds seats on Lagos-Kano");
    expect(checkStory({ headline: "New Lagos-Kano flights", detail: "Sample Air adds seats" }, s)).toMatch(/new/);
  });
  it("wants an accusation told as one", () => {
    const s = src("Passenger accuses airline of fraud in Lagos");
    expect(checkStory({ headline: "Airline cheated passenger", detail: "It happened in Lagos" }, s)).toMatch(/alleged/);
    expect(typeof checkStory({ headline: "Alleged fraud by airline", detail: "A passenger made the claim in Lagos" }, s)).toBe("object");
  });
});

describe("the live AI's first mistakes", () => {
  const airline = src("Politician inaugurates as new airline set to begin operations in Nigeria");
  const crash = src("Nigeria\u2019s XEJet suspends scheduled flights after fatal Embraer ERJ-145 crash");
  const bird = src("United Nigeria Airlines grounds aircraft after bird strike", "The airline has adjusted parts of its flight schedule.");
  it.each([
    [airline, "New airline to begin operations", "The minister inaugurated the launch", /minister/],
    [airline, "New airline begins operations", "It was inaugurated in Nigeria", /planned/],
    [crash, "XEJet suspends scheduled flights", "Following an alleged fatal crash", /alleged/],
    [crash, "Scheduled flights are suspended", "It follows a fatal crash", /XEJet/],
    [bird, "Aircraft grounded", "Flight schedule adjusted after bird strike", /too little/],
  ])("refuses them", (s, headline, detail, why) => {
    expect(checkStory({ headline, detail }, s)).toMatch(why);
  });
  it("adds nothing about a crash", () => {
    const headline = "XEJet suspends flights after fatal crash";
    expect(checkStory({ headline, detail: "After the Embraer ERJ\u2011145 crashed on approach" }, crash)).toMatch(/approach/);
    expect(checkStory({ headline, detail: "Its Embraer ERJ\u2011145 crashed; scheduled flights are suspended" }, crash)).toMatchObject({ written: true, visual: { type: "plain_navy" } });
  });
  it("does not take \"How to Plan\" for a plan", () => {
    const guide = src("Manchester to Lagos Nonstop From March 30, 2027: How to Plan");
    expect(checkStory({ headline: "Nonstop Manchester to Lagos starts March 2027", detail: "Flights run nonstop from March 30, 2027" }, guide)).toMatchObject({ written: true });
  });
  it("takes the corrected words", () => {
    for (const [s, headline, detail] of [
      [airline, "New airline set to begin operations", "It has been inaugurated ahead of operations"],
      [crash, "XEJet suspends its scheduled flights", "It follows the fatal crash of an Embraer ERJ-145"],
      [bird, "United Nigeria grounds plane after bird strike", "Parts of its flight schedule have been adjusted"],
      [src("Vice-President opens Sample Air base"), "Sample Air base is opened", "The vice president opened the airline's base"],
    ] as [VideoSource, string, string][]) expect(checkStory({ headline, detail }, s)).toMatchObject({ written: true });
  });
});

describe("visualFrom", () => {
  it("shows amounts only as the paper has them", () => {
    const pic = (value: string, s = ROUTE) => visualFrom("big_number", { value, label: "fare" }, s);
    expect(pic("₦150,000")).toEqual({ type: "big_number", value: "₦150,000", label: "fare" });
    expect(pic("30%")).toMatchObject({ value: "30%" });
    expect(pic("$150,000").type).toBe("plain_sky");
    expect(pic("₦30").type).toBe("plain_sky");
    expect(pic("₦5", src("Fuel bill hits N5 billion")).type).toBe("plain_sky");
    expect(pic("₦5bn", src("Fuel bill hits N5 billion"))).toMatchObject({ value: "₦5bn" });
  });
  it("falls back to the sky when data is missing or not in the story", () => {
    expect(visualFrom("route_map", { from: "Lagos", to: "Kano" }, ROUTE).type).toBe("plain_sky");
    expect(visualFrom("route_map", { from: "Lagos" }, ROUTE).type).toBe("plain_sky");
    expect(visualFrom("new_airline", { name: "Sample Air" }, ROUTE).type).toBe("plain_sky");
    expect(visualFrom("photo_of_minister", {}, ROUTE).type).toBe("plain_sky");
  });
  it("fills the others", () => {
    expect(visualFrom("airport_codes", { from: "Lagos", to: "London" }, src("Sample Air plans Lagos-London"))).toMatchObject({ from: { code: "LOS" }, to: { code: "LON" } });
    expect(visualFrom("flap_board", { word: "delayed", subject: "Kano" }, src("Flights delayed at Kano airport"))).toMatchObject({ word: "DELAYED", subject: "Kano" });
    expect(visualFrom("dial", { value: 48, unit: "hours" }, src("Airlines get 48-hour deadline"))).toMatchObject({ value: "48", unit: "hours" });
    expect(visualFrom("dial", { value: 24, unit: "hours" }, src("Airlines get 48-hour deadline")).type).toBe("plain_sky");
  });
});

describe("grave stories", () => {
  it("knows a crash or deaths, not a deadline", () => {
    expect(isGrave(src("Four killed as plane crashes"))).toBe(true);
    expect(isGrave(src("NCAA gives airlines a deadline"))).toBe(false);
  });
  it("shows them on plain navy", () => {
    expect(visualFrom("location_pin", { city: "Lagos" }, src("Plane crashes near Lagos")).type).toBe("plain_navy");
    expect(fromTitle(src("Plane crashes near Lagos")).visual.type).toBe("plain_navy");
  });
});

describe("videoScript", () => {
  const NOW = new Date("2026-12-31T23:30:00Z"); // already 1 January in Lagos
  it("asks again once, only for what failed, then uses the paper's headline", async () => {
    const prompts: string[] = [];
    const bad = src("NCAA warns airlines over delayed refunds to passengers");
    const script = await videoScript([ROUTE, bad], async (p) => {
      prompts.push(p);
      return JSON.stringify({ stories: [good, { story: 2, headline: "NCAA fines 5 airlines", detail: "Refunds are late" }] });
    }, NOW);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('story 2: "5" is not in the story');
    expect(prompts[1]).not.toContain(ROUTE.title);
    expect(script).toMatchObject({ date: "1 January 2027", grave: false, stories: [{ written: true }, { written: false, visual: { type: "plain_sky" } }] });
    expect(script.stories[1].detail.join(" ")).toBe(bad.title);
  });
  it("still makes a video when the AI does not answer", async () => {
    const script = await videoScript([src("Four killed as plane crashes")], async () => { throw new Error("down"); }, NOW);
    expect(script).toMatchObject({ grave: true, stories: [{ written: false, visual: { type: "plain_navy" } }] });
  });
  it("keeps the order and at most 8", async () => {
    const script = await videoScript(Array.from({ length: 10 }, (_, i) => src(`Airline story ${i + 20}`)), async () => "nonsense", NOW);
    expect(script.stories.map((s) => s.headline.join(" "))).toEqual(Array.from({ length: 8 }, (_, i) => `Airline story ${i + 20}`));
  });
});
