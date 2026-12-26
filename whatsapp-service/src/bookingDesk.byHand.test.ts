import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, isRebookTrigger, rebookCabin, type DeskApi, type TicketRead } from "./bookingDesk";
import type { PnrOnSite } from "../../src/modules/booking-desk/rebookByHand";

const GROUP = "g@g.us";
const ROOM = "room@g.us";
const flight = { from: "ABV", to: "LOS", date: "2099-01-02", time: "12:45", cls: "L", baggageKg: 20 };

function setup(ticket: Partial<TicketRead> = {}, site: Partial<PnrOnSite> = {}, logins = 1) {
  const sent: { chatId: string; text: string }[] = [];
  const all = [{ userId: "u1", name: "Florence" }, { userId: "u2", name: "Musa" }];
  const api = {
    logins: vi.fn(async () => all.slice(0, logins)),
    rebookOf: vi.fn(async () => ({ status: "no", reason: "not_found" })),
    pnrOnSite: vi.fn(async () => ({ state: "ready", until: null, passengers: [{ title: "Mr", firstName: "MUSA", lastName: "BELLO" }], phone: "08030000000", email: "name@example.com", flights: [], ...site })),
    check: vi.fn(async (request: object) => ({ status: "ready", request, flight: { departureTime: "12:45", label: "12:45 PM", price: "₦1" } })),
    book: vi.fn(async () => ({ jobId: "j1", status: "PENDING" })),
    job: vi.fn(async () => ({ status: "SUCCESS", result: { pnr: "1ABCD2", totalPayable: 160000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", timeLimit: "Fri 2 Jan, 10:13 AM" } })),
    screenshot: vi.fn(async () => Buffer.from("png")),
    readPnr: vi.fn(async () => ({ pnr: "1ABCD2", airline: "ARIK", surnames: ["BELLO"], flights: [flight], amount: 149859, ...ticket })),
    airlineOf: vi.fn(async () => null),
  };
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async (chatId, _b, text) => void sent.push({ chatId, text: text ?? "" }), groupName: async () => "Bella" },
    { get: () => ROOM, set: () => true }
  );
  const msg = (chatId: string, text: string, over: object) => desk.handle({ chatId, isGroup: true, senderId: "a@lid", senderIds: ["a@lid"], messageId: `m${Math.random()}`, text, quoted: null, ...over });
  const tag = { quoted: { messageId: "x", text: "" }, quotedMedia: async () => ({ buffer: Buffer.from("p"), mimeType: "image/png" }) };
  return {
    api,
    rebook: async (text = "rebook", over: object = tag) => { await msg(GROUP, text, over); await vi.advanceTimersByTimeAsync(6000); },
    room: async (text: string) => { await msg(ROOM, text, {}); await vi.advanceTimersByTimeAsync(6000); },
    group: () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text),
    toRoom: () => sent.filter((s) => s.chatId === ROOM).map((s) => s.text),
  };
}

describe("rebook on a ticket staff booked by hand", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the cabin can be named", () => {
    expect(isRebookTrigger("rebook business")).toBe(true);
    expect(isRebookTrigger("Reinstate premium class please")).toBe(true);
    expect(rebookCabin("rebook first class")).toBe("FIRST");
    expect(isRebookTrigger("rebook him on business tomorrow")).toBe(false);
  });
  it("Arik: contacts from the PNR, flight from the picture, back on the same PNR", async () => {
    const s = setup();
    await s.rebook();
    expect(s.api.pnrOnSite).toHaveBeenCalledWith({ userId: "u1", airline: "ARIK", pnr: "1ABCD2" });
    expect(s.api.check).not.toHaveBeenCalled();
    expect(s.api.book).toHaveBeenCalledTimes(1);
    expect(s.api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "12:45", userId: "u1", rebook: { pnr: "1ABCD2", samePnr: true, byHand: true }, request: expect.objectContaining({ phone: "08030000000", email: "name@example.com", cabin: "ECONOMY" }) }));
    expect(s.group()[1]).toContain("New fare: 160,000");
    expect(s.toRoom()).toEqual([]);
  });
  it("several logins: the control room is asked once", async () => {
    const s = setup({}, {}, 2);
    await s.rebook();
    expect(s.api.pnrOnSite).not.toHaveBeenCalled();
    expect(s.toRoom()).toHaveLength(1);
    expect(s.toRoom()[0]).toContain("Expired PNR: 1ABCD2 (booked by hand)");
    await s.room("2");
    expect(s.api.pnrOnSite).toHaveBeenCalledWith(expect.objectContaining({ userId: "u2" }));
    expect(s.api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u2" }));
    expect(s.toRoom().filter((t) => t.includes("rebook request"))).toHaveLength(1);
  });
  it("United: asks the cabin before any login is used, then books new", async () => {
    const s = setup({ airline: "UNITED", flights: [{ ...flight, cls: undefined }] }, { flights: [flight] });
    await s.rebook();
    expect(s.group()[1]).toContain("rebook premium");
    expect(s.api.pnrOnSite).not.toHaveBeenCalled();
    await s.rebook("rebook premium");
    expect(s.api.check).toHaveBeenCalledTimes(1);
    expect(s.api.book).toHaveBeenCalledTimes(1);
    expect(s.api.book).toHaveBeenCalledWith(expect.objectContaining({ rebook: { pnr: "1ABCD2", samePnr: false, byHand: true }, request: expect.objectContaining({ cabin: "PREMIUM" }) }));
  });
  it.each([
    [{ state: "on_hold" as const, until: "2099-01-01T09:13:00.000Z" }, "Ticket still valid till"],
    [{ state: "issued" as const }, "already issued"],
    [{ phone: null }, "• phone number"],
  ])("not booked: %o", async (site, text) => {
    const s = setup({}, site);
    await s.rebook();
    expect(s.group()[1]).toContain(text);
    expect(s.api.book).not.toHaveBeenCalled();
  });
  it("other people on the PNR, or the site failing: only the control room hears", async () => {
    const s = setup({ surnames: ["OKAFOR"] });
    await s.rebook();
    expect(s.toRoom()[0]).toContain("aren't the ones");
    const f = setup();
    f.api.pnrOnSite.mockRejectedValue(new Error("Couldn't open booking"));
    await f.rebook();
    expect(f.toRoom()[0]).toContain("Couldn't open booking");
    for (const x of [s, f]) {
      expect(x.group()).toEqual(["Copy"]);
      expect(x.api.book).not.toHaveBeenCalled();
    }
  });
  it("no picture, or an airline it can't read: said so", async () => {
    const s = setup();
    await s.rebook("rebook", { quoted: { messageId: "x", text: "1ABCD2" } });
    expect(s.group()[1]).toContain("Tag the ticket picture");
    const v = setup({ airline: "VALUEJET" });
    await v.rebook();
    expect(v.group()[1]).toContain("I can't find 1ABCD2");
    expect(v.api.pnrOnSite).not.toHaveBeenCalled();
  });
});
