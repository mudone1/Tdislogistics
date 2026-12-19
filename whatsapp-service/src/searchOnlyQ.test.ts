import { describe, it, expect } from "vitest";
import { groupQuoteRequest, isBareQuoteTrigger, isQuoteTrigger, noteBotQuestion, quoteRequestFor } from "./searchOnly";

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
    noteBotQuestion(priv("Q Lagos to Abuja"), "Which date would you like to travel?", false, now);
    expect(quoteRequestFor(priv("Friday"), false, now + 60_000)).toBe("Friday");
    expect(quoteRequestFor(priv("thanks"), false, now + 120_000)).toBeNull();
  });

  it("does not wait for an answer after prices or a statement", () => {
    noteBotQuestion(priv("Q Lagos to Abuja Friday"), "Air Peace ₦120,000. Want another date?", true, 0);
    expect(quoteRequestFor(priv("ok"), false, 1000)).toBeNull();
    noteBotQuestion(priv("Q Lagos to Abuja Friday"), "No flights found on that date.", false, 0);
    expect(quoteRequestFor(priv("ok"), false, 1000)).toBeNull();
  });

  it("an answer after 15 minutes is ignored", () => {
    noteBotQuestion(priv("Q Lagos"), "Where to?", false, 0);
    expect(quoteRequestFor(priv("Abuja"), false, 16 * 60_000)).toBeNull();
  });

  it("in a group, only the person who was asked can answer without Q", () => {
    noteBotQuestion(grp("Q Lagos to Abuja", "a@s.whatsapp.net"), "Which date?", false, 0);
    expect(quoteRequestFor(grp("Monday", "b@s.whatsapp.net"), false, 1000)).toBeNull();
    expect(quoteRequestFor(grp("Friday", "a@s.whatsapp.net"), false, 1000)).toBe("Friday");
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
