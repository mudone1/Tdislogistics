import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, isCopyCommand, mayBeRequest, type DeskApi, type DeskMessage, type ReadResult } from "./bookingDesk";

const GROUP = "dons@g.us";
const OTHER = "other@g.us";
const ROOM = "room@g.us";
const LID = "77@lid"; // where private messages go
const STAFF = "2348030000001@s.whatsapp.net";
const REQUEST = "United Abuja to Lagos 2 Jan 7am\nMr John Okafor";
const details = {
  airline: "UNITED", origin: "ABV", destination: "LOS", date: "2099-01-02", time: "07:00",
  passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }], phone: "08031234567", email: "john@example.com",
};
const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } };
const missing = (...items: string[]): ReadResult => ({ status: "missing", missing: items, request: { ...details } });
const choose: ReadResult = {
  status: "choose", request: details, askedTime: "07:00 AM",
  flights: [{ departureTime: "08:15", label: "08:15 AM", price: "₦95,000" }, { departureTime: "11:10", label: "11:10 AM", price: "₦95,000" }],
};

function setup(results: ReadResult[]) {
  const sent: { chatId: string; text: string }[] = [];
  const state = { status: "SUCCESS", privateFails: false, refuses: "" };
  const api = {
    read: vi.fn(async () => results.shift()!),
    logins: vi.fn(async () => [{ userId: "u1", name: "Florence" }]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    cancel: vi.fn(async () => true),
    job: vi.fn(async () => state.status === "SUCCESS" ? { status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 150000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } } : { status: state.status }),
    screenshot: vi.fn(async () => Buffer.from("png")),
  };
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    {
      sendText: async (chatId, text) => {
        if (chatId === state.refuses || (state.privateFails && !chatId.endsWith("@g.us"))) throw new Error("not on WhatsApp");
        sent.push({ chatId, text });
      },
      sendImage: async (chatId, _b, caption) => void sent.push({ chatId, text: caption ?? "" }),
      groupName: async (id) => (id === GROUP ? "Don's group" : "Other group"),
    },
    { get: () => ROOM, set: () => true }
  );
  let n = 0;
  const say = (text: string, over: Partial<DeskMessage> = {}) =>
    desk.handle({ chatId: GROUP, isGroup: true, senderId: LID, senderIds: [GROUP, LID, STAFF], messageId: `m${++n}`, text, quoted: null, ...over });
  const copy = (id = "r1", text = REQUEST, chatId = GROUP) => say("Copy", { chatId, quoted: { messageId: id, text, senderId: "cust@lid" } });
  // The private chat can come under either id.
  const dm = (text: string, quoted?: string, chatId = LID) =>
    say(text, { chatId, isGroup: false, senderId: chatId, senderIds: [chatId], quoted: quoted ? { messageId: "q", text: quoted } : null });
  const to = (chatId: string) => sent.filter((m) => m.chatId === chatId).map((m) => m.text);
  return { api, sent, state, say, copy, dm, to };
}

describe('"copy" replying to a request (TDIS, 2026-12-25)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("which messages could be requests", () => {
    expect(isCopyCommand("Copy.")).toBe(true);
    expect(isCopyCommand("copy boss")).toBe(false);
    for (const t of [REQUEST, "john okafor lagos abuja tomorrow", "27Dec LOS-ABV Ada Bello", "26TH OF DEC PHC to Lagos Mr A B", "28/12 kano abuja musa ali", "Pls book and issue 2 Jan ABV LOS Mr A B", "Air Peace future fare economy LOS-ABV\nMr John Okafor", "Future Full Fare business Arik ABV LOS Mrs Ada Obi"]) expect(mayBeRequest(t), t).toBe(true);
    for (const t of ["", "Good morning", "I have paid 150,000", "B United ABV-LOS 2 Jan", "R 22 Dec", "Kindly reschedule to 22 Dec", "PNR ABC123 2 Jan", "How much is Abuja to Lagos tomorrow", "Please issue 2 Jan", "How much is the future fare"]) expect(mayBeRequest(t), t).toBe(false);
  });

  it("everything there: only the itinerary reaches the group", async () => {
    const s = setup([ready]);
    expect(await s.copy()).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.to(GROUP)).toEqual(["150,000\n*Kindly confirm the itinerary before advising issuance*", "ABC123"]);
    expect(s.sent.length).toBe(2);
  });

  it("Future Fare has no date in the message: booked like the others (TDIS, 2026-12-27)", async () => {
    const s = setup([ready]);
    expect(await s.copy("ff1", "Air Peace future fare economy LOS-ABV\nMr John Okafor")).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect((s.api.read.mock.calls[0] as unknown[])[0]).toBe("Air Peace future fare economy LOS-ABV\nMr John Okafor");
    expect(s.to(GROUP).at(-1)).toBe("ABC123");
  });

  it("a passed date: the new one replaces it, never added under the old one", async () => {
    const s = setup([missing("travel date (the date given has passed)"), ready]);
    await s.copy();
    expect(s.to(LID)[0]).toContain("has passed");
    await s.dm("28 Dec");
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.api.read.mock.calls[1]).toEqual([REQUEST, undefined, undefined, "28 Dec"]);
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("copy again while waiting for the answer: started afresh with the message as it is now, and booked once", async () => {
    const s = setup([missing("travel date (the date given has passed)"), missing("phone number"), ready]);
    await s.copy();
    const edited = REQUEST.replace("2 Jan", "5 Jan");
    await s.copy("r1", edited);
    expect((s.api.read.mock.calls[1] as unknown[])[0]).toBe(edited);
    expect(s.to(LID)).toHaveLength(2);
    await s.dm("08031234567");
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.api.book).toHaveBeenCalledTimes(1);
    expect(await s.copy("r1", edited)).toBe(true); // booked: only talk now
    expect(s.api.read).toHaveBeenCalledTimes(3);
  });

  it("copy on its own, or on something that isn't a request: nothing read, nothing said", async () => {
    const s = setup([]);
    expect(await s.say("copy")).toBe(false);
    expect(await s.copy("x", "I have paid")).toBe(false);
    expect(s.api.read).not.toHaveBeenCalled();
    expect(s.sent).toEqual([]);
  });

  it("no name, date or route: silence everywhere, and a later reply to that message starts nothing", async () => {
    for (const what of ["passenger name with title (Mr/Mrs/Ms)", "route (from and to)", "travel date"]) {
      const s = setup([missing(what, "phone number")]);
      await s.copy();
      expect(await s.say("7am tomorrow", { quoted: { messageId: "r1", text: REQUEST } })).toBe(false);
      await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
      expect(s.sent).toEqual([]);
      expect(s.api.book).not.toHaveBeenCalled();
    }
  });

  it("something else missing: asked privately, answered there, booked in the group", async () => {
    const s = setup([missing("airline", "title (Mr/Mrs/Ms/Miss) for John Okafor"), ready]);
    await s.copy();
    expect(s.to(GROUP)).toEqual([]);
    expect(s.to(LID)[0]).toMatch(/^\*Request 1 — Don's group\*\nMr John Okafor, ABV to LOS, 2 Jan 2099\n\nPlease send:/);
    // The customer writing in the group isn't an answer.
    expect(await s.say("United, Mr John Okafor", { senderId: "cust@lid", senderIds: ["cust@lid"] })).toBe(false);
    await s.dm("united mr");
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.to(GROUP).at(-1)).toBe("ABC123");
    expect(s.to(GROUP)).not.toContain("Copy");
  });

  it("time not there: picked privately, also when the chat comes under the phone number", async () => {
    const s = setup([choose]);
    await s.copy();
    expect(s.to(GROUP)).toEqual([]);
    expect(await s.dm("2", undefined, STAFF)).toBe(true);
    expect(s.api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "11:10", sessionKey: `whatsapp:${GROUP}` }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.to(GROUP).at(-1)).toBe("ABC123");
  });

  it("someone else's private chat can't answer it", async () => {
    const s = setup([choose]);
    await s.copy();
    expect(await s.dm("2", undefined, "88@lid")).toBe(false);
    expect(s.api.book).not.toHaveBeenCalled();
  });

  it("two waiting at once: a bare number is never guessed, a reply to the question picks", async () => {
    const s = setup([choose, choose]);
    await s.copy("r1");
    await s.copy("r2", REQUEST, OTHER);
    const [, second] = s.to(LID);
    await s.dm("1");
    expect(s.to(LID).at(-1)).toContain("2 requests are waiting for your answer");
    expect(s.api.book).not.toHaveBeenCalled();
    await s.dm("1", second);
    expect(s.api.book).toHaveBeenCalledTimes(1);
    expect(s.api.book).toHaveBeenCalledWith(expect.objectContaining({ sessionKey: `whatsapp:${OTHER}` }));
    await s.dm("1", second); // answered already
    expect(s.to(LID).at(-1)).toBe("That request is no longer waiting for an answer.");
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("a second copy, or a copy on a request B already took, never books twice", async () => {
    const s = setup([ready, ready]);
    await Promise.all([s.copy(), s.copy()]);
    await vi.advanceTimersByTimeAsync(5000);
    await s.copy();
    expect(s.api.book).toHaveBeenCalledTimes(1);
    const b = setup([ready, ready]);
    await b.say("B", { quoted: { messageId: "r1", text: REQUEST } });
    await b.copy();
    await vi.advanceTimersByTimeAsync(5000);
    await b.copy();
    expect(b.api.book).toHaveBeenCalledTimes(1);
  });

  it("another B in the group doesn't touch it", async () => {
    const s = setup([choose, ready]);
    await s.copy();
    await s.say("B United ABV-LOS 3 Jan Mr C D");
    await vi.advanceTimersByTimeAsync(5000);
    await s.dm("1");
    expect(s.api.book).toHaveBeenCalledTimes(2);
  });

  it("B on the same request takes over from an unanswered copy", async () => {
    const s = setup([choose, ready]);
    await s.copy();
    await s.say("B", { quoted: { messageId: "r1", text: REQUEST } });
    expect(await s.dm("1")).toBe(false);
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("C works in the group and in the private chat", async () => {
    const s = setup([choose, choose, ready]);
    await s.copy();
    expect(await s.say("C", { quoted: { messageId: "r1", text: REQUEST } })).toBe(true);
    expect(await s.dm("1")).toBe(false);
    await s.copy();
    expect(await s.dm("cancel")).toBe(true);
    expect(await s.dm("1")).toBe(false);
    expect(s.to(GROUP)).toEqual([]);
    await s.copy(); // cancelled: it can be started again
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("nobody answers for an hour: closed, they are told, and copy starts it again", async () => {
    const s = setup([choose, ready]);
    await s.copy();
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(s.to(LID).at(-1)).toContain("Closed: no answer for an hour");
    expect(await s.dm("1")).toBe(false);
    await s.copy();
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("no flights: said privately; a private message that fails goes to the control room", async () => {
    const s = setup([{ status: "none", request: details }]);
    await s.copy();
    expect(s.to(GROUP)).toEqual([]);
    expect(s.to(LID)[0]).toContain("No United");
    const f = setup([choose]);
    f.state.privateFails = true;
    await f.copy();
    expect(f.to(ROOM)[0]).toContain("I couldn't message the person");
    expect(f.to(GROUP)).toEqual([]);
  });

  it("one of their ids refused: the other is used, and nobody else is told", async () => {
    const s = setup([choose]);
    s.state.refuses = LID;
    await s.copy();
    expect(s.to(STAFF)[0]).toContain("Request 1");
    expect(s.to(ROOM)).toEqual([]);
    expect(await s.dm("1", undefined, STAFF)).toBe(true);
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it("other commands in the private chat are not answers", async () => {
    const s = setup([missing("phone number")]);
    await s.copy();
    expect(await s.dm("Q ABV-LOS 20 Dec")).toBe(false);
    expect(s.api.read).toHaveBeenCalledTimes(1);
  });
});
