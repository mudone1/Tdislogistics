import { describe, expect, it } from "vitest";
import { GAP_MS, PartnerNews, duration, inNewsLettering, isPartnerGroup, type PartnerNewsState } from "./partnerNews";

const ROOM = "room@g.us";
const flush = () => new Promise((r) => setTimeout(r, 5));
function setup(opts: { fail?: string; onSend?: (n: number) => void } = {}) {
  let saved: PartnerNewsState | null = null;
  const sent: { to: string; text: string; id: string }[] = [];
  const sleeps: number[] = [];
  let clock = 1_800_000_000_000;
  const io = {
    send: async (to: string, text: string) => {
      if (to === opts.fail) return null;
      sent.push({ to, text, id: `m${sent.length + 1}` });
      if (to !== ROOM) opts.onSend?.(sent.filter((x) => x.to !== ROOM).length);
      return `m${sent.length}`;
    },
    groups: async () => [
      { id: "a@g.us", name: "Mr A & TDIS " },
      { id: "b@g.us", name: "B's tkt" },
      { id: "c@g.us", name: "C and TDIS" },
      { id: "x@g.us", name: "Trading Challenge" },
    ],
    ready: () => true,
    sleep: async (ms: number) => void (sleeps.push(ms), (clock += ms)),
    now: () => clock,
  };
  const store = { load: () => saved, save: (s: PartnerNewsState) => void (saved = s) };
  const news = new PartnerNews(io, store);
  const tag = async (text: string, quotedId: string | null, id = "staff") => {
    const r = news.reply(ROOM, { id, text, quotedId });
    await r;
    await flush();
    return r !== null;
  };
  return { news, sent, sleeps, tag, out: () => sent.filter((x) => x.to !== ROOM), last: () => sent.at(-1)!, again: () => new PartnerNews(io, store), state: () => saved, put: store.save };
}

describe("partner news", () => {
  it("knows a partner group", () => {
    const is = (name: string, id = "g") => isPartnerGroup({ id, name });
    for (const n of ["Mr A & TDIS", "A&TDIS", "A& TDIS ticket ", "Mr F and TDIS", "Mr. T & TDIS AGENT", "M's Ticket", "MD’s Tickets", "O's Tkt ", "S tkt"]) expect(is(n)).toBe(true);
    for (const n of ["TDIS TICKETERS", "TDIS Payment Confirmation", "BOT_TDIS CONTROL ROOM", "Bot Demo Group", "Testing Bot", "Trading Challenge", "TDIS new staff ticket"]) expect(is(n)).toBe(false);
    expect(is("X & TDIS", "120363411036125264@g.us")).toBe(false);
  });

  it("shows the write-up, asks, and on Y sends one by one, 10 groups every 30 minutes", async () => {
    const s = setup();
    await s.news.propose(ROOM, "STORY");
    expect(s.sent[0]!.text).toBe("STORY");
    expect(s.sent[1]!.text).toContain("(3 groups)");
    expect(s.out()).toEqual([]);
    expect(await s.tag("Y", null)).toBe(false); // not tagged
    expect(await s.tag("nice one", "m2")).toBe(false);
    expect(s.out()).toEqual([]);
    expect(await s.tag("Y", "m2")).toBe(true);
    expect(s.out().map((x) => [x.to, x.text])).toEqual([["a@g.us", "STORY"], ["b@g.us", "STORY"], ["c@g.us", "STORY"]]);
    expect(s.sleeps).toEqual([GAP_MS, GAP_MS]);
    expect(GAP_MS * 10).toBe(30 * 60_000);
    expect(duration(61 * GAP_MS)).toBe("3 hours");
    expect(s.last().text).toContain("sent to 3 partner groups");
    await s.tag("Y", "m2");
    expect(s.out()).toHaveLength(3);
  });

  it("sends nothing on N", async () => {
    const s = setup();
    await s.news.propose(ROOM, "STORY");
    await s.tag("n", "m2");
    await s.tag("y", "m2");
    expect(s.out()).toEqual([]);
  });

  it("E: the edited write-up tagged to the E is posted and asked about again", async () => {
    const s = setup();
    await s.news.propose(ROOM, "STORY");
    await s.tag("E", "m2", "their-e");
    await s.tag("Y", "m2"); // not while the edit is awaited
    expect(s.out()).toEqual([]);
    await s.tag("too short", "their-e");
    const edited = "NEW ROUTES\n\nThe flight now starts on 2 February, see https://a.example/x";
    await s.tag(edited, "their-e");
    const [post, ask] = s.sent.slice(-2);
    expect(post!.text).toBe(inNewsLettering(edited));
    expect(ask!.text).toContain("Should this be sent");
    await s.tag("Y", "m2"); // the first question
    expect(s.last().text).toContain("closed");
    expect(s.out()).toEqual([]);
    await s.tag("yes", ask!.id);
    expect(s.out().map((x) => x.text)).toEqual(Array(3).fill(post!.text));
  });

  it("stops on N while sending", async () => {
    let s!: ReturnType<typeof setup>;
    s = setup({ onSend: (n) => void (n === 1 && s.news.reply(ROOM, { id: "z", text: "N", quotedId: "m2" })) });
    await s.news.propose(ROOM, "STORY");
    await s.tag("Y", "m2");
    expect(s.out()).toHaveLength(1);
    expect(s.sent.some((x) => x.text.startsWith("Done"))).toBe(false);
  });

  it("names the groups it couldn't reach, and never sends twice after a restart", async () => {
    const s = setup({ fail: "b@g.us" });
    await s.news.propose(ROOM, "STORY");
    await s.tag("Y", "m2");
    expect(s.last().text).toContain("Not sent to:\nB's tkt");
    s.again().resume();
    await flush();
    expect(s.out()).toHaveLength(2);
  });

  it("keeps the gap when it goes on after a restart", async () => {
    const s = setup();
    await s.news.propose(ROOM, "STORY");
    s.put({ ...s.state()!, stage: "SENDING", left: [{ id: "c@g.us", name: "C" }], sent: 2, lastAt: 1_800_000_000_000 - 60_000 });
    s.again().resume();
    await flush();
    expect(s.sleeps).toEqual([GAP_MS - 60_000]);
    expect(s.out().map((x) => x.to)).toEqual(["c@g.us"]);
    expect(s.last().text).toContain("sent to 3 partner groups");
  });

  it("puts ordinary letters into the write-up's lettering", () => {
    const t = inNewsLettering("BIG NEWS 1\nHello 2 https://a.example/Ab");
    expect(t).toBe("𝗕𝗜𝗚 𝗡𝗘𝗪𝗦 𝟭\n𝘏𝘦𝘭𝘭𝘰 𝟤 https://a.example/Ab");
    expect(inNewsLettering("𝓗𝓮𝓵𝓵𝓸 𝟐")).toBe("𝘏𝘦𝘭𝘭𝘰 𝟤"); // an older write-up copied back
    expect(inNewsLettering(t)).toBe(t);
  });
});
