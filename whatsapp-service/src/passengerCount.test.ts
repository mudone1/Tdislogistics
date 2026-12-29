import { afterEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, type DeskApi, type DeskMessage, type ReadResult } from "./bookingDesk";
import { checkIssuedTicket } from "./issuedTickets";

const GAP = 'check the passengers: I read 3 (A B, C D, E F), but the message also has Peter Obiora. Send all the names again, one on each line, or reply "3 pax" if 3 is correct';
const details = {
  airline: "UNITED", origin: "BNI", destination: "ABV", date: "2099-01-03", time: "12:00",
  passengers: [{ title: "Mr", firstName: "A", lastName: "B" }], phone: "08031234567", email: "a@b.com",
};
const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "12:00", label: "12:00 PM" } };
const missing = (item: string): ReadResult => ({ status: "missing", missing: [item], request: { ...details } });

function setup(results: ReadResult[]) {
  const sent: string[] = [];
  const api = {
    read: vi.fn(async (_text: string) => results.shift()!),
    logins: vi.fn(async () => [{ userId: "u1", name: "Florence" }]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    job: vi.fn(async () => ({ status: "RUNNING" })),
  };
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    { sendText: async (chatId, text) => void (chatId === "g@g.us" && sent.push(text)), sendImage: async () => {}, groupName: async () => "Group" },
    { get: () => "room@g.us", set: () => true }
  );
  const say = (text: string, over: Partial<DeskMessage> = {}) =>
    desk.handle({ chatId: "g@g.us", isGroup: true, senderId: "s@lid", senderIds: ["s@lid"], messageId: text, text, quoted: null, ...over });
  return { api, sent, say };
}

describe("fewer passengers read than the message has (TDIS, 2026-12-25)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks and books nothing; "3 pax" answers it', async () => {
    const s = setup([missing(GAP), ready]);
    await s.say("B United BNI ABV 3 Jan 12pm Mr A B");
    expect(s.sent.at(-1)).toContain("I read 3");
    expect(s.api.book).not.toHaveBeenCalled();
    expect(await s.say("3 pax")).toBe(true);
    expect(s.api.read.mock.calls[1]![0]).toMatch(/\n3 pax$/);
    expect(s.api.book).toHaveBeenCalledTimes(1);
  });

  it('ages nobody got: "all adults" answers it, and only then', async () => {
    const s = setup([missing('whose ages these are (8yrs): I read 3 passengers and all as adults. Send all the names again, or reply "all adults"'), ready]);
    await s.say("B United BNI ABV 3 Jan 12pm Mr A B");
    expect(s.api.book).not.toHaveBeenCalled();
    expect(await s.say("All adults")).toBe(true);
    expect(s.api.read.mock.calls[1]![0]).toMatch(/\nAll adults$/);
    expect(s.api.book).toHaveBeenCalledTimes(1);
    const other = setup([missing("phone number")]);
    await other.say("B United BNI ABV 3 Jan 12pm Mr A B");
    expect(await other.say("all adults")).toBe(false);
  });

  it('the number alone answers it too, tagged or not', async () => {
    for (const text of ["3", "*3*"]) {
      const s = setup([missing(GAP), ready]);
      await s.say("B United BNI ABV 3 Jan 12pm Mr A B");
      expect(await s.say(text)).toBe(true);
      expect(s.api.read.mock.calls[1]![0]).toMatch(/\n3 pax$/);
      expect(s.api.book).toHaveBeenCalledTimes(1);
    }
    const other = setup([missing("phone number")]);
    await other.say("B United BNI ABV 3 Jan 12pm Mr A B");
    expect(await other.say("3")).toBe(false);
  });

  it('"3 pax" in the chat is no answer when something else was asked', async () => {
    const s = setup([missing("phone number")]);
    await s.say("B United BNI ABV 3 Jan 12pm Mr A B");
    expect(await s.say("3 pax")).toBe(false);
    expect(s.api.read).toHaveBeenCalledTimes(1);
  });

  it("WhatsApp statuses and channels are never read for tickets; a group is", async () => {
    vi.stubEnv("CONNECTOR_SERVICE_API_KEY", "test");
    const fetched = vi.fn(async () => new Response(JSON.stringify({ watching: false })));
    vi.stubGlobal("fetch", fetched);
    const download = vi.fn(async () => Buffer.from("x"));
    await checkIssuedTicket("status@broadcast", "1", { kind: "image", mimeType: "image/jpeg" }, download);
    await checkIssuedTicket("123@newsletter", "2", { kind: "image", mimeType: "image/jpeg" }, download);
    expect(fetched).not.toHaveBeenCalled();
    await checkIssuedTicket("g@g.us", "3", { kind: "image", mimeType: "image/jpeg" }, download);
    expect(fetched).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});
