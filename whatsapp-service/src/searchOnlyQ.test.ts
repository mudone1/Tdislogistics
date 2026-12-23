import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { CRANE_MARK, groupQuoteRequest, isBareQuoteTrigger, handleSearchOnlyMessage, isQuoteTrigger, noteBotQuestion, perDay, quoteRequestFor } from "./searchOnly";

describe("group quotes need Q", () => {
  it("Q at the start asks for a quote", () => {
    expect(isQuoteTrigger("Q Abuja to Lagos tomorrow")).toBe(true);
    expect(isQuoteTrigger("q: abv los 15 dec")).toBe(true);
    expect(groupQuoteRequest("Q Abuja to Lagos tomorrow", undefined, false)).toBe("Abuja to Lagos tomorrow");
  });
  it("a route without Q is left alone", () => {
    expect(groupQuoteRequest("Abuja to Lagos tomorrow", undefined, false)).toBeNull();
    expect(groupQuoteRequest("Quick one, Abuja to Lagos tomorrow", undefined, false)).toBeNull();
  });
  it("a bare Q replying to a message quotes that message", () => {
    expect(isBareQuoteTrigger("Q")).toBe(true);
    expect(isBareQuoteTrigger("q.")).toBe(true);
    expect(groupQuoteRequest("Q", "Abuja to Lagos 15 Dec", false)).toBe("Abuja to Lagos 15 Dec");
    expect(groupQuoteRequest("Q", "Q Abuja to Lagos 15 Dec", false)).toBe("Abuja to Lagos 15 Dec");
    expect(groupQuoteRequest("Q", undefined, false)).toBeNull();
  });
  it("tagging the bot still works", () => {
    expect(groupQuoteRequest("@tdisbot Abuja to Lagos tomorrow", undefined, true)).toBe("Abuja to Lagos tomorrow");
  });
});

describe("replies only on Q, a tag or an answer to the bot's question", () => {
  const priv = (text: string) => ({ chatId: "234800@s.whatsapp.net", isGroup: false, senderName: null, text, senderId: "234800@s.whatsapp.net" });
  const grp = (text: string, senderId: string) => ({ chatId: "123@g.us", isGroup: true, senderName: null, text, senderId });

  it("ignores a greeting in a private chat", () => {
    expect(quoteRequestFor(priv("Hello"), false)).toBeNull();
  });

  it("answers Q in a private chat", () => {
    expect(quoteRequestFor(priv("Q Lagos to Abuja tomorrow"), false)).toBe("Lagos to Abuja tomorrow");
  });

  it("takes the answer to the bot's question once, within 15 minutes", () => {
    const now = 1_000_000;
    noteBotQuestion(priv("Q Lagos to Abuja"), "Lagos to Abuja", "Which date would you like to travel?", false, now);
    const asked = quoteRequestFor(priv("Friday"), false, now + 60_000)!;
    expect(asked).toContain("Lagos to Abuja");
    expect(asked).toContain("Friday");
    expect(quoteRequestFor(priv("thanks"), false, now + 120_000)).toBeNull();
  });

  it("does not wait for an answer after prices or a statement", () => {
    noteBotQuestion(priv("Q Lagos to Abuja Friday"), "Lagos to Abuja Friday", "Air Peace ₦120,000. Want another date?", true, 0);
    expect(quoteRequestFor(priv("ok"), false, 1000)).toBeNull();
    noteBotQuestion(priv("Q Lagos to Abuja Friday"), "Lagos to Abuja Friday", "No flights found on that date.", false, 0);
    expect(quoteRequestFor(priv("ok"), false, 1000)).toBeNull();
  });

  it("an answer after 15 minutes is ignored", () => {
    noteBotQuestion(priv("Q Lagos"), "Lagos", "Where to?", false, 0);
    expect(quoteRequestFor(priv("Abuja"), false, 16 * 60_000)).toBeNull();
  });

  it("in a group, only the person who was asked can answer without Q", () => {
    noteBotQuestion(grp("Q Lagos to Abuja", "a@s.whatsapp.net"), "Lagos to Abuja", "Which date?", false, 0);
    expect(quoteRequestFor(grp("Monday", "b@s.whatsapp.net"), false, 1000)).toBeNull();
    expect(quoteRequestFor(grp("Friday", "a@s.whatsapp.net"), false, 1000)).toContain("Friday");
  });
});

describe("Q with changes replying to an earlier request", () => {
  it("the earlier request with the changes on top", () => {
    const asked = groupQuoteRequest("Q 22 Dec", "Q Abuja to Lagos tomorrow", false)!;
    expect(asked).toContain("Abuja to Lagos tomorrow");
    expect(asked).toContain("22 Dec");
    expect(asked.indexOf("22 Dec")).toBeGreaterThan(asked.indexOf("Abuja to Lagos tomorrow"));
  });
  it("a Q replying to chatter is just the Q", () => {
    expect(groupQuoteRequest("Q Abuja to Lagos 22 Dec", "Good morning all", false)).toBe("Abuja to Lagos 22 Dec");
  });
});

describe("changes replying to a Q request, without Q", () => {
  it("a new route and date: the earlier request with the changes", () => {
    const asked = groupQuoteRequest("Los- Guangzhou China 28/12/26", "Q Los can on 29th", false)!;
    expect(asked).toContain("Los can on 29th");
    expect(asked).toContain("Los- Guangzhou China 28/12/26");
  });
  it("chatter replying to a Q request stays quiet", () => {
    expect(groupQuoteRequest("thanks", "Q Los can on 29th", false)).toBeNull();
    expect(groupQuoteRequest("ok", "Q Los can on 29th", false)).toBeNull();
  });
  it("a reply to a message that wasn't a Q request stays quiet", () => {
    expect(groupQuoteRequest("Lagos to Abuja 28/12/26", "Good morning", false)).toBeNull();
  });
});

describe("Q replying to a B request (TDIS, 2026-12-17)", () => {
  const b = "B United ABV to LOS 20 Dec 7am\nMr John Okafor\n08031234567 john@example.com";
  it("bare Q: the airline the request names (TDIS, 2026-12-18), no names' contacts", () => {
    const q = groupQuoteRequest("Q", b, false)!;
    expect(q).toContain("on the airline it names");
    expect(q).toMatch(/united/i);
    expect(q).not.toContain("08031234567");
    expect(q).not.toContain("john@example.com");
  });
  it("Q with an airline: that airline", () => {
    const q = groupQuoteRequest("Q ValueJet", b, false)!;
    expect(q).not.toContain("on every airline");
    expect(q).toContain("ValueJet");
  });
});

describe("Q on a customer's request (TDIS, 2026-12-18)", () => {
  const req = "Iwadola Samson\nAbuja Lagos\n8am - 9am tomorrow\n08058787878";
  it("Q all: route, date and time on every airline, no name or phone", () => {
    const q = groupQuoteRequest("Q all", req, false)!;
    expect(q).toContain("on every airline");
    expect(q).toMatch(/abuja lagos/i);
    expect(q).toMatch(/8am - 9am tomorrow/i);
    expect(q).not.toContain("08058787878");
    expect(q).not.toContain("With these changes");
  });
  it("Q all asks for every cabin; a bare Q doesn't", () => {
    expect(groupQuoteRequest("Q all", "Abv bcu\n22 dec,return 24", false)).toMatch(/\ball cabins\b/);
    expect(groupQuoteRequest("Q", req, false)).not.toMatch(/\ball\b/i);
  });

  it("bare Q: every airline when the request names none", () => {
    expect(groupQuoteRequest("Q", req, false)).toContain("on every airline");
  });
  it("Q ValueJet: that airline; Q all on a request naming one: every airline", () => {
    expect(groupQuoteRequest("Q ValueJet", req, false)).toContain("on ValueJet");
    const q = groupQuoteRequest("Q all", "B United ABV LOS 20 Dec 7am Mr John Okafor 0803 123 4567", false)!;
    expect(q).toContain("on every airline");
    expect(q).not.toMatch(/united/i);
  });
  it("Q with a new date: the request with that change", () => {
    const q = groupQuoteRequest("Q 22 Dec", req, false)!;
    expect(q).toContain("With these changes");
    expect(q).toMatch(/22 dec/i);
  });
});

describe("staff chat after the bot's question (TDIS, 2026-12-20)", () => {
  const from = (text: string, quotedText = "") => ({ chatId: "777@g.us", isGroup: true, senderName: null, text, quotedText, senderId: "p@s.whatsapp.net" });
  it("chatter gets no reply and the answer after it still works", () => {
    noteBotQuestion(from("Q"), "Abuja to Lagos", "Which date?", false, 0);
    expect(quoteRequestFor(from("Checking...", "Abiola Seriki Ayeni\n\nAbvLos\nToday or Tomorrow"), false, 1000)).toBeNull();
    expect(quoteRequestFor(from("Waiting please"), false, 2000)).toBeNull();
    const asked = quoteRequestFor(from("tomorrow"), false, 3000)!;
    expect(asked).toContain("Abuja to Lagos");
    expect(asked).toContain("tomorrow");
  });
  it("another customer's details are not the answer", () => {
    noteBotQuestion(from("Q"), "Abuja to Lagos", "Which date?", false, 0);
    expect(quoteRequestFor(from("Mr John Okafor Kano Lagos 22 Dec 08031234567"), false, 1000)).toBeNull();
    expect(quoteRequestFor(from("B United ABV to LOS 20 Dec 7am"), false, 1000)).toBeNull();
  });
});

describe("a request that takes either of two days (TDIS, 2026-12-20)", () => {
  const req = "Abiola Seriki Ayeni\n\nAbvLos\nToday or Tomorrow\n\n\n\nAny Airline";
  it("the customer's request in the group: one search per day", () => {
    const days = perDay(groupQuoteRequest("Q", req, false)!);
    expect(days.map((d) => d.day)).toEqual(["Today", "Tomorrow"]);
    expect(days[0].message).toMatch(/abvlos\s+today/i);
    expect(days[0].message).not.toMatch(/tomorrow/i);
    expect(days[1].message).toMatch(/abvlos\s+tomorrow/i);
    expect(days[1].message).not.toMatch(/today/i);
  });
  it("other ways to write two days", () => {
    const days = (t: string) => perDay(t).map((d) => d.day);
    expect(days("ABV LOS today/tomorrow")).toEqual(["today", "tomorrow"]);
    expect(days("ABV LOS either Monday or Tuesday")).toEqual(["Monday", "Tuesday"]);
    expect(days("ABV LOS 22 or 23 Dec")).toEqual(["22 Dec", "23 Dec"]);
    expect(days("ABV LOS 31 Dec or 1 Jan")).toEqual(["31 Dec", "1 Jan"]);
    expect(days("ABV LOS 8am - 9am today or tomorrow")).toEqual(["today", "tomorrow"]);
  });
  it("one date or a return trip stays one search", () => {
    for (const t of ["ABV LOS tomorrow", "ABV LOS 22 Dec return 24 Dec", "ABV LOS today or tomorrow, return Friday", "ABV or LOS tomorrow", "ABV LOS 20/12/2026"]) {
      expect(perDay(t)).toEqual([{ day: null, message: t }]);
    }
  });
  const now = Date.parse("2026-12-20T11:27:00Z");
  const on = (t: string) => perDay(t, now).map((d) => d.day);
  const asked = "Please is it possible to get a flight from Jos to Lagos any day between 21st to 23rd?";
  it("any day between two dates: each of them (TDIS, 2026-12-20)", () => {
    const days = perDay(groupQuoteRequest("q", asked, false)!, now);
    expect(days.map((d) => d.day)).toEqual(["21 Dec", "22 Dec", "23 Dec"]);
    expect(days[1].message).toBe("Please is it possible to get a flight from Jos to Lagos 22 Dec?");
  });
  it("other ways to write a range", () => {
    const three = ["21 Dec", "22 Dec", "23 Dec"];
    for (const t of ["21st - 23rd", "21-23 Dec", "from 21st to 23rd December", "between 21st and 23rd", "21 Dec to 23 Dec", "Dec 21 - 23", "any day from 21 to 23", "Monday 21st to Wednesday 23rd", "tomorrow to 23rd", "tomorrow till Wednesday", "between 19th and 23rd"]) {
      expect([t, on("JOS LOS " + t).slice(-3)]).toEqual([t, three]);
    }
    expect(on("JOS LOS 30th to 2nd")).toEqual(["30 Dec", "31 Dec", "1 Jan", "2 Jan"]);
    expect(on("JOS LOS 30 Dec - 2 Jan")).toEqual(["30 Dec", "31 Dec", "1 Jan", "2 Jan"]);
    expect(on("JOS LOS 4 to 6 Jan 7am")).toEqual(["4 Jan", "5 Jan", "6 Jan"]);
  });
  it("a long range: the first five days, and it says so", () => {
    const days = perDay("JOS LOS 21st to 30th", now);
    expect(days).toHaveLength(5);
    expect(days.map((d) => !!d.more)).toEqual([false, false, false, false, true]);
  });
  it("lists of days", () => {
    expect(on("ABV LOS 22nd and 23rd")).toEqual(["22nd", "23rd"]);
    expect(on("ABV LOS 21, 22 or 23 Dec")).toEqual(["21 Dec", "22 Dec", "23 Dec"]);
    expect(on("ABV LOS Dec 22 or 23")).toEqual(["Dec 22", "23 Dec"]);
    expect(on("ABV LOS today, tomorrow or Monday")).toEqual(["today", "tomorrow", "Monday"]);
  });
  it("a Q with days, replying to the bot's prices for another day", () => {
    const days = perDay(groupQuoteRequest("Q 22nd and 23rd", "Flights JOS → LOS on 2026-12-21\n\nVALUEJET\n\n12:40 PM @262,500", false)!, now);
    expect(days.map((d) => d.day)).toEqual(["22nd", "23rd"]);
  });
  it("times, one written date, numbers of people and returns are not ranges", () => {
    for (const t of ["ABV LOS tomorrow 7am - 9am", "ABV LOS tomorrow between 7 and 9", "ABV LOS tomorrow 7-9am", "ABV LOS Monday, 21st December", "ABV LOS 20-12-2026", "ABV LOS 20/12", "ABV LOS 2026-12-21", "ABV LOS 2 to 3 adults 21st", "ABV LOS 21st to 23rd return", "ABV LOS 21st, coming back 23rd", "ABV LOS 21 Dec 12pm", "ABV LOS 1 and 2 adults tomorrow", "tomorrow ABV to LOS"]) {
      expect([t, perDay(t, now)]).toEqual([t, [{ day: null, message: t }]]);
    }
  });
  it("Q with one date replaces the whole range", () => {
    const q = groupQuoteRequest("Q 22 Dec", asked + "\n+234 803 000 0000", false)!;
    expect(q).not.toMatch(/21st|23rd/);
    expect(perDay(q, now)).toHaveLength(1);
  });
  it("Q with one date replaces both days", () => {
    const q = groupQuoteRequest("Q tomorrow", req + "\n+234 803 000 0000", false)!;
    expect(q).not.toMatch(/today or tomorrow/i);
    expect(q).toMatch(/abvlos/i);
    expect(perDay(q)).toHaveLength(1);
  });
});

describe("what is sent to the group", () => {
  const send = async (text: string, quotedText: string, replies: object[], senderId = "p@s.whatsapp.net") => {
    const searched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      searched.push(JSON.parse(init.body).message);
      const next = replies.shift();
      if (!next) throw new Error("site down");
      return new Response(JSON.stringify(next), { status: 200 });
    }));
    const sent: string[] = [];
    const sender = { sendText: async (_c: string, t: string) => void sent.push(t), setTyping: async () => {} };
    await handleSearchOnlyMessage({ chatId: "888@g.us", isGroup: true, senderName: null, text, quotedText, senderId }, sender as never);
    return { searched, sent };
  };
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const req = "AbvLos\nToday or Tomorrow\nAny Airline";
  it("both days, each labelled", async () => {
    const { searched, sent } = await send("Q", req, [{ reply: "PRICES A", result: {} }, { reply: "PRICES B", result: {} }]);
    expect(searched).toHaveLength(2);
    expect(searched[0]).toMatch(/Abv Los\s+Today/);
    expect(sent.slice(-2)).toEqual(["*Today*\nPRICES A", "*Tomorrow*\nPRICES B"]);
  });
  it("a range past five days says it stopped", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-20T11:27:00Z"));
    const { searched, sent } = await send("Q ABV LOS 21st to 30th", "", Array.from({ length: 5 }, () => ({ reply: "PRICES", result: {} })), "r@s.whatsapp.net");
    expect(searched).toHaveLength(5);
    expect(sent.at(-2)).toBe("*25 Dec*\nPRICES");
    expect(sent.at(-1)).toContain("first 5 days");
  });
  it("one failed day doesn't hide the other", async () => {
    const { sent } = await send("Q", req, [{ reply: "PRICES A", result: {} }]);
    expect(sent.some((t) => t.startsWith("*Today*\nPRICES A"))).toBe(true);
    expect(sent.at(-1)).toMatch(/^\*Tomorrow\*\n/);
  });
  it("a question is asked once, and its answer searches both days", async () => {
    const first = await send("Q Lagos today or tomorrow", "", [{ reply: "Where to?" }], "z@s.whatsapp.net");
    expect(first.searched).toHaveLength(1);
    const second = await send("Abuja", "", [{ reply: "A", result: {} }, { reply: "B", result: {} }], "z@s.whatsapp.net");
    expect(second.searched).toHaveLength(2);
    expect(second.searched[0]).toContain("Lagos");
    expect(second.searched[0]).toContain("Abuja");
  });
});

describe("Q crane: the Crane airlines' own sites (TDIS, 2026-12-23)", () => {
  const from = (text: string, quotedText = "", senderId = "c@s.whatsapp.net") => ({ chatId: "999@g.us", isGroup: true, senderName: null, text, quotedText, senderId });
  const ask = (text: string, quotedText = "") => quoteRequestFor(from(text, quotedText), false);
  it("the word anywhere in the Q, with or without an airline", () => {
    expect(ask("Q crane ABV-LOS 24 Dec")).toBe(CRANE_MARK + "\nABV-LOS 24 Dec");
    expect(ask("q Crane Air Peace ABV-LOS 24 Dec")).toBe(CRANE_MARK + "\nAir Peace ABV-LOS 24 Dec");
    expect(ask("Q Air Peace crane ABV-LOS 24 Dec")).toBe(CRANE_MARK + "\nAir Peace ABV-LOS 24 Dec");
    expect(ask("Q ABV-LOS 24 Dec on crane sites")).toBe(CRANE_MARK + "\nABV-LOS 24 Dec");
    expect(ask("Q all crane ABV-LOS 24 Dec")).toBe(CRANE_MARK + "\nall ABV-LOS 24 Dec");
  });
  it("replying to a customer's request", () => {
    const req = "Iwadola Samson\nAbuja Lagos\n8am - 9am tomorrow\n08058787878";
    const q = ask("Q crane", req)!;
    expect(q).toContain(CRANE_MARK);
    expect(q).toMatch(/abuja lagos/i);
    expect(q).not.toContain("08058787878");
    expect(ask("Q crane Arik", req)).toContain("on Arik Air");
    expect(ask("Q all crane", req)).toContain("Show all cabins.");
    expect(ask("Q crane", "Abuja to Lagos 24 Dec")).toBe(CRANE_MARK + "\nAbuja to Lagos 24 Dec");
  });
  it("a new date replying to a Q crane stays on crane; a plain Q and chat don't", () => {
    expect(ask("Q 25 Dec", "Q crane ABV-LOS 24 Dec")).toContain(CRANE_MARK);
    expect(ask("Q ABV-LOS 24 Dec")).not.toContain(CRANE_MARK);
    expect(ask("the crane site is down, ABV-LOS 24 Dec")).toBeNull();
  });
  it("the answer to the bot's question stays on crane", () => {
    noteBotQuestion(from("Q crane"), CRANE_MARK + "\nAbuja to Lagos", "Which date?", false, 0);
    expect(quoteRequestFor(from("tomorrow"), false, 1000)).toContain(CRANE_MARK);
  });

  it("one airline in use: the others now, its prices when it is free, to the same chat", async () => {
    vi.useFakeTimers();
    try {
      const leg = { origin: "ABV", destination: "LOS", date: "2026-12-24", timeOfDay: null, airline: null, message: "x", crane: true, waitingFor: "ARIK" };
      const bodies: { crane?: boolean; message?: string; returnLeg?: { waitingFor?: string } }[] = [];
      const replies = [{ reply: "AIR PEACE PRICES", result: {}, craneWaiting: [leg] }, { reply: "still", craneWaiting: [leg] }, { reply: "ARIK PRICES", result: {} }];
      vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
        bodies.push(JSON.parse(init.body));
        return new Response(JSON.stringify(replies.shift()), { status: 200 });
      }));
      const sent: [string, string][] = [];
      const sender = { sendText: async (c: string, t: string) => void sent.push([c, t]), setTyping: async () => {} };
      await handleSearchOnlyMessage(from("Q crane ABV-LOS 24 Dec"), sender as never);
      expect(sent.at(-1)).toEqual(["999@g.us", "AIR PEACE PRICES"]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent.at(-1)).toEqual(["999@g.us", "ARIK PRICES"]);
      expect(sent.some(([, t]) => t === "still")).toBe(false);
      expect(bodies[0]).toMatchObject({ crane: true, message: "ABV-LOS 24 Dec" });
      expect(bodies[1].returnLeg?.waitingFor).toBe("ARIK");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
