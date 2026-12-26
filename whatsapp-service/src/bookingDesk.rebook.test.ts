import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, isRebookTrigger, stillValid, taggedPnr, type DeskApi, type DeskJob, type DeskMessage, type RebookLookup } from "./bookingDesk";

const GROUP = "g@g.us";
const ROOM = "room@g.us";
const details = { airline: "ARIK", origin: "ABV", destination: "LOS", date: "2099-01-02", time: "12:45", returnDate: null, cabin: "ECONOMY" as const, passengers: [{ title: "Mr", firstName: "Abdul", lastName: "Omoto" }], phone: "0803", email: "a@b.com" };
const ready = (over: object = {}): RebookLookup => ({ status: "ready", request: details, samePnr: true, oldTotal: 149859, usf: false, ...over });

function setup(found: RebookLookup, job: Partial<DeskJob> & { total?: number } = {}) {
  const sent: { chatId: string; text: string; image?: boolean }[] = [];
  const api = {
    logins: vi.fn(async () => [{ userId: "u1", name: "Florence" }]),
    rebookOf: vi.fn(async () => found),
    check: vi.fn(async (request: typeof details) => ({ status: "ready", request, flight: { departureTime: "12:45", label: "12:45 PM", price: "₦1" } })),
    book: vi.fn(async () => ({ jobId: "j1", status: "PENDING" })),
    job: vi.fn(async () => ({ status: "SUCCESS", result: { pnr: "1CCHPL", totalPayable: job.total ?? 149859, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", timeLimit: "Fri 2 Jan, 10:13 AM" }, ...job })),
    screenshot: vi.fn(async () => Buffer.from("png")),
    readPnr: vi.fn(async () => ({ pnr: "1CCHPL", airline: "ARIK", surnames: [], flights: [] })),
    airlineOf: vi.fn(async () => "ARIK"),
  };
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async (chatId, _b, text) => void sent.push({ chatId, text: text ?? "", image: true }), groupName: async () => "Bella" },
    { get: () => ROOM, set: () => true }
  );
  const say = (text: string, over: Partial<DeskMessage> = {}) => desk.handle({ chatId: GROUP, isGroup: true, senderId: "a@lid", senderIds: ["a@lid"], messageId: `m${Math.random()}`, text, quoted: null, ...over });
  const group = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
  const room = () => sent.filter((s) => s.chatId === ROOM).map((s) => s.text);
  return { api, say, group, room };
}
const onPnr = { quoted: { messageId: "x", text: "1CCHPL" } };

describe("the word", () => {
  it("rebook alone, with the PNR, or politely", () => {
    for (const t of ["rebook", "Rebook.", "re-book", "REBOOK 1CCHPL", "rebook this ticket please", "Rebook PNR: 1cchpl", "reinstate", "Re-instate it please", "REINSTATE 1CCHPL"]) expect(isRebookTrigger(t)).toBe(true);
    for (const t of ["rebook him for tomorrow", "please can we rebook", "rebooked", "rebook sister", "reinstate him tomorrow", "reinstated", "R 20 Dec", "book"]) expect(isRebookTrigger(t)).toBe(false);
    expect(taggedPnr("1CCHPL")).toBe("1CCHPL");
    expect(taggedPnr("MIIBMR")).toBe("MIIBMR");
    expect(taggedPnr("PNR: MIIBMR Lagos")).toBe("MIIBMR");
    expect(taggedPnr("he travels MONDAY ok")).toBeNull();
  });
  it("says how long a valid ticket has left", () => {
    const now = Date.parse("2026-12-26T08:48:00Z");
    expect(stillValid("2026-12-26T09:13:00.000Z", now)).toBe("Ticket still valid till Sat 26 Dec, 10:13 AM (25 minutes left)");
    expect(stillValid("26Dec26 11:49", now)).toBe("Ticket still valid till Sat 26 Dec, 11:49 AM (2 hours 1 minute left)");
    expect(stillValid(null, now)).toBe("Ticket still valid");
  });
});

describe("rebook in a group", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("same price: the normal message, on the old PNR", async () => {
    const { api, say, group } = setup(ready());
    expect(await say("rebook", onPnr)).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.check).not.toHaveBeenCalled();
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "12:45", rebook: { pnr: "1CCHPL", samePnr: true } }));
    expect(group()).toEqual(["Copy", "149,859\n*Kindly confirm the itinerary before advising issuance*\n*Ticket time limit: Fri 2 Jan, 10:13 AM*", "1CCHPL"]);
  });
  it.each([[133000, "133,000"], [170000, "170,000"]])("another price: New fare %s", async (total, text) => {
    const { say, group } = setup(ready(), { total });
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(group()[1]).toBe(`*New fare: ${text}*\n*Kindly confirm the itinerary before advising issuance*\n*Ticket time limit: Fri 2 Jan, 10:13 AM*`);
  });
  it("reads the PNR from the ticket picture", async () => {
    const { api, say } = setup(ready());
    await say("rebook", { quoted: { messageId: "x", text: "149,859\n*Kindly confirm the itinerary before advising issuance*\n*Ticket time limit: Sat 26 Dec, 8:45 AM*" }, quotedMedia: async () => ({ buffer: Buffer.from("p"), mimeType: "image/png" }) });
    expect(api.readPnr).toHaveBeenCalled();
    expect(api.rebookOf).toHaveBeenCalledWith("1CCHPL");
  });
  it("the other airlines: the flight is searched, then booked new", async () => {
    const { api, say } = setup(ready({ samePnr: false, request: { ...details, airline: "UNITED" } }));
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ rebook: { pnr: "1CCHPL", samePnr: false } }));
  });
  it("a return ticket: both flights and both times as they were", async () => {
    const request = { ...details, airline: "UNITED", returnDate: "2099-01-09", returnTime: "16:20" };
    const { api, say } = setup(ready({ samePnr: false, request }));
    api.check.mockImplementation(async (r) => ({ status: "ready", request: r, flight: { departureTime: "12:45", label: "12:45 PM", price: "₦1" }, returnFlight: { departureTime: "16:20", label: "4:20 PM", price: "₦1" } }));
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.check.mock.calls[0]![0]).toEqual(request);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ request, departureTime: "12:45", returnTime: "16:20" }));
    const vj = setup(ready({ request: { ...request, airline: "VALUEJET" } }));
    await vj.say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(vj.api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "12:45", returnTime: "16:20", rebook: { pnr: "1CCHPL", samePnr: true } }));
  });
  it("a multi-trip ticket: every journey in one booking", async () => {
    const legs = [{ origin: "QRW", destination: "LOS", date: "2099-01-02", time: "12:35" }, { origin: "LOS", destination: "ABV", date: "2099-01-05", time: "10:50" }];
    const request = { ...details, airline: "ENUGU", legs };
    const { api, say } = setup(ready({ samePnr: false, request }));
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.book).toHaveBeenCalledTimes(1);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ request }));
  });
  it("USF: no price reaches the group", async () => {
    const { say, group } = setup(ready({ samePnr: false, usf: true, request: { ...details, airline: "UNITED" } }), { total: 99000 });
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(group().join(" ")).not.toMatch(/99,000|New fare/);
  });
  it("still valid, found before or on the airline's site: said so, nothing booked", async () => {
    const until = "2099-01-01T09:13:00.000Z";
    const a = setup({ status: "valid", until });
    await a.say("rebook", onPnr);
    expect(a.group()[1]).toMatch(/^Ticket still valid till Thu 1 Jan, 10:13 AM \(/);
    expect(a.api.book).not.toHaveBeenCalled();
    const b = setup(ready(), { status: "FAILED", result: undefined, error: { detail: `REBOOK_STOP:on_hold:[${until}] — x` } });
    await b.say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(b.group()[1]).toMatch(/^Ticket still valid till Thu 1 Jan/);
    expect(b.room()).toEqual([]);
  });
  it("not the bot's booking, or issued: said so", async () => {
    const a = setup({ status: "no", reason: "not_found" });
    await a.say("rebook", onPnr);
    expect(a.group()[1]).toContain("I can't find 1CCHPL");
    const b = setup({ status: "no", reason: "issued" });
    await b.say("reinstate", onPnr);
    expect(b.group()[1]).toBe("1CCHPL wasn't rebooked: it is already issued.");
  });
  it("no seat in the cabin: the group is told", async () => {
    const { say, group } = setup(ready(), { status: "FAILED", result: undefined, error: { detail: "SEATS_SHORT:cabin:0:ECONOMY — x" } });
    await say("rebook", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(group()[1]).toContain("No economy seats left");
  });
  it("only on a tagged ticket: anything else is chat, nothing said or looked up", async () => {
    const { api, say, group, room } = setup(ready());
    const picture = async () => ({ buffer: Buffer.from("p"), mimeType: "image/png" });
    await say("rebook", { quoted: { messageId: "x", text: "ok noted, he travels MONDAY" } });
    await say("rebook");
    await say("reinstate 1CCHPL");
    // A ticket posted just before, not tagged (whatsapp.ts passes it with no message id).
    await say("rebook", { quoted: { messageId: null, text: "" }, quotedMedia: picture });
    expect([...group(), ...room()]).toEqual([]);
    expect(api.rebookOf).not.toHaveBeenCalled();
    expect(api.readPnr).not.toHaveBeenCalled();
  });
  it("reinstate is the same command", async () => {
    const { api, say } = setup(ready());
    await say("Reinstate", onPnr);
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ rebook: { pnr: "1CCHPL", samePnr: true } }));
  });
});
