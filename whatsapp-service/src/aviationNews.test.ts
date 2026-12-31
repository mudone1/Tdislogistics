import { describe, expect, it } from "vitest";
import { AviationNews, isNewsCommand, type NewsState } from "./aviationNews";

const BOSS = "2348000000001";
function setup(over: { fetch?: () => Promise<{ message: string | null; titles: string[] }>; chatId?: string | null; ready?: boolean; sends?: boolean } = {}) {
  let state: NewsState = { chatId: over.chatId === undefined ? "boss@lid" : over.chatId, lastDay: null, seen: [] };
  const sent: string[] = [];
  const to: string[] = [];
  let calls = 0;
  let urgentNews: { message: string | null; titles: string[] } = { message: null, titles: [] };
  let checks = 0;
  let now = new Date("2026-12-27T07:05:00Z"); // 8:05 AM Lagos
  const news = new AviationNews(
    {
      number: () => BOSS,
      group: "staff@g.us",
      ready: () => over.ready ?? true,
      send: async (c, t) => (over.sends === false ? false : (sent.push(t), to.push(c), true)),
      fetch: async (_seen, urgent) => urgent ? (checks++, urgentNews) : (calls++, over.fetch ? over.fetch() : { message: "NEWS", titles: ["A"] }),
      now: () => now,
    },
    { load: () => state, save: (s) => void (state = s) }
  );
  return { news, sent, to, calls: () => calls, checks: () => checks, breaking: (t: string | null) => void (urgentNews = { message: t, titles: t ? [t] : [] }), state: () => state, at: (iso: string) => void (now = new Date(iso)) };
}

describe("aviation news", () => {
  it("reads only the word itself as the command", () => {
    for (const t of ["news", "News", "aviation news please", "news now!"]) expect(isNewsCommand(t)).toBe(true);
    for (const t of ["any news on my refund", "newspaper", "good news", ""]) expect(isNewsCommand(t)).toBe(false);
  });
  it("sends once a day, from 8 AM Lagos", async () => {
    const s = setup();
    s.at("2026-12-27T06:59:00Z");
    await s.news.tick();
    expect(s.sent).toEqual([]);
    s.at("2026-12-27T07:00:00Z");
    await s.news.tick();
    await s.news.tick();
    expect(s.sent).toEqual(["NEWS"]);
    expect(s.to).toEqual(["staff@g.us"]);
    expect(s.state()).toMatchObject({ lastDay: "2026-12-27", seen: ["A"] });
    s.at("2026-12-28T07:10:00Z");
    await s.news.tick();
    expect(s.sent).toHaveLength(2);
  });
  it("stays silent when nothing is new, while not connected, and before the first \"news\"", async () => {
    const none = setup({ fetch: async () => ({ message: null, titles: [] }) });
    await none.news.tick();
    expect(none.sent).toEqual([]);
    expect(none.state().lastDay).toBe("2026-12-27");
    for (const s of [setup({ ready: false }), setup({ chatId: null })]) {
      await s.news.tick();
      expect(s.calls()).toBe(0);
    }
  });
  it("hands the daily stories on for the video, but never a crash alert or a private answer", async () => {
    const story = { title: "A", source: "P", url: "u", publishedAt: "", summary: "", meaning: "" };
    const got: string[] = [];
    let state: NewsState = { chatId: "boss@lid", lastDay: null, seen: [] };
    const news = new AviationNews(
      {
        number: () => BOSS, group: "staff@g.us", ready: () => true, send: async () => true, now: () => new Date("2026-12-27T07:05:00Z"),
        fetch: async (_s, urgent) => ({ message: urgent ? "CRASH" : "NEWS", titles: [], stories: [story] }),
        sentDaily: (day, stories) => { got.push(`${day} ${stories.length}`); throw new Error("video trouble"); },
      },
      { load: () => state, save: (s) => void (state = s) }
    );
    await news.asked("boss@lid");
    expect(got).toEqual([]);
    await news.tick(); // daily, then the crash alert
    expect(got).toEqual(["2026-12-27 1"]);
    expect(state.lastDay).toBe("2026-12-27"); // the video's trouble does not send the text twice
  });
  it("sends important news at any hour, once, and still sends the daily news", async () => {
    const s = setup();
    s.at("2026-12-26T23:00:00Z"); // midnight Lagos
    s.breaking("CRASH");
    await s.news.tick();
    expect(s.sent).toEqual(["CRASH"]);
    expect(s.to).toEqual(["staff@g.us"]);
    expect(s.state()).toMatchObject({ lastDay: null, seen: ["CRASH"] });
    s.breaking(null);
    s.at("2026-12-26T23:10:00Z");
    await s.news.tick();
    expect(s.checks()).toBe(1); // every 20 minutes, not 10
    s.at("2026-12-26T23:20:00Z");
    await s.news.tick();
    expect(s.checks()).toBe(2);
    s.at("2026-12-27T07:00:00Z");
    await s.news.tick();
    expect(s.sent).toEqual(["CRASH", "NEWS"]);
  });
  it("remembers a crash after many other headlines", async () => {
    let n = 0;
    const s = setup({ fetch: async () => ({ message: "NEWS", titles: Array.from({ length: 200 }, () => `T${n++}`) }) });
    s.breaking("CRASH | 2026-12-27 | A | B | C");
    await s.news.tick();
    s.breaking(null);
    for (const d of ["28", "29", "30"]) {
      s.at(`2026-12-${d}T07:05:00Z`);
      await s.news.tick();
    }
    expect(s.state().seen).toHaveLength(401);
    expect(s.state().seen[0]).toBe("CRASH | 2026-12-27 | A | B | C");
  });
  it("remembers a headline for 14 days, also one kept before the days were noted", async () => {
    let n = 0;
    const s = setup({ fetch: async () => ({ message: "NEWS", titles: [`T${n++}`] }) });
    s.state().seen.push("OLD");
    await s.news.tick();
    expect(s.state()).toMatchObject({ seen: ["OLD", "T0"], sentOn: { OLD: "2026-12-27", T0: "2026-12-27" } });
    s.at("2027-01-10T07:05:00Z");
    await s.news.tick();
    expect(s.state().seen).toEqual(["OLD", "T0", "T1"]);
    s.at("2027-01-11T07:05:00Z");
    await s.news.tick();
    expect(s.state().seen).toEqual(["T1", "T2"]);
    expect(s.state().sentOn).toEqual({ T1: "2027-01-10", T2: "2027-01-11" });
  });
  it("tries three times when it fails, and doesn't count an unsent story as seen", async () => {
    const s = setup({ sends: false });
    for (let i = 0; i < 5; i++) await s.news.tick();
    expect(s.calls()).toBe(3);
    expect(s.state()).toMatchObject({ lastDay: null, seen: [] });
  });
  it("knows the boss by number, or by the kept chat when no number is shown", () => {
    const s = setup();
    expect(s.news.isBoss("x@lid", ["x@lid", `${BOSS}@s.whatsapp.net`])).toBe(true);
    expect(s.news.isBoss("boss@lid", ["boss@lid", null])).toBe(true);
    expect(s.news.isBoss("x@lid", ["x@lid", "2348000000002@s.whatsapp.net"])).toBe(false);
    expect(setup({ chatId: null }).news.isBoss("x@lid", ["x@lid"])).toBe(false);
  });
  it("answers staff in the staff group, never in another group", async () => {
    const s = setup();
    const anyone = ["x@lid", "2348000000002@s.whatsapp.net"];
    expect(s.news.answers("staff@g.us", anyone)).toBe(true);
    expect(s.news.answers("customers@g.us", [`${BOSS}@s.whatsapp.net`])).toBe(false);
    expect(s.news.answers("x@lid", anyone)).toBe(false);
    await s.news.asked("staff@g.us");
    expect(s.to).toEqual(["staff@g.us", "staff@g.us"]);
    expect(s.state()).toMatchObject({ chatId: "boss@lid", seen: ["A"] }); // not repeated at 8 AM
  });
  it("answers when asked and keeps the chat", async () => {
    const s = setup({ chatId: null });
    await s.news.asked("new@lid");
    expect(s.state().chatId).toBe("new@lid");
    expect(s.sent.at(-1)).toBe("NEWS");
    expect(s.to.at(-1)).toBe("new@lid");
    expect(s.state()).toMatchObject({ seen: [], asked: ["A"] }); // the group still gets it
  });
});
