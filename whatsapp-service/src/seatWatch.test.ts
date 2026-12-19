import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, type PickStore, type SavedPicks, type DeskApi, type DeskJob, type DeskMessage, type DeskRequestDetails, type ReadResult } from "./bookingDesk";
import { departsAt, from12h, memoryWatchStore, monitorCommand, isMonitorTrigger, type WatchStore } from "./seatWatch";

const GROUP = "customers@g.us";
const ROOM = "room@g.us";
const MIN = 60_000;

const details: DeskRequestDetails = {
  airline: "UNITED",
  origin: "ABV",
  destination: "LOS",
  date: "2026-12-24",
  time: "07:00",
  cabin: "ECONOMY",
  passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }],
  phone: "08031234567",
  email: "john@example.com",
};
const premium = { cabin: "PREMIUM" as const, name: "Premium", price: "₦300,000" };
const full: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM", price: null, offer: premium } };
const open: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM", price: "₦150,000" } };
const MB = "MB United ABV LOS 24 Dec 7am Mr John Okafor 08031234567 john@example.com";
const booked: DeskJob = { status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 150000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } };
const failed = (message: string): DeskJob => ({ status: "FAILED", error: { message } });

function setup(reads: ReadResult[], checks: ReadResult[], jobs: DeskJob[] = [], store: WatchStore = memoryWatchStore(), picks: PickStore | null = null) {
  const sent: { chatId: string; text: string }[] = [];
  const api = {
    read: vi.fn(async () => reads.shift()!),
    check: vi.fn(async () => checks.shift() ?? full),
    logins: vi.fn(async () => [{ userId: "u-florence", name: "Florence" }, { userId: "u-mohammed", name: "Mohammed" }]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    job: vi.fn(async () => jobs.shift() ?? booked),
    screenshot: vi.fn(async () => Buffer.from("png")),
  };
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    {
      sendText: async (chatId, text) => void sent.push({ chatId, text }),
      sendImage: async (chatId, _b, caption) => void sent.push({ chatId, text: caption ?? "" }),
      groupName: async () => "Don's group",
    },
    { get: () => ROOM, set: () => false },
    null,
    store,
    picks
  );
  const say = (text: string, over: Partial<DeskMessage> = {}) =>
    desk.handle({ chatId: GROUP, isGroup: true, senderId: "don@lid", senderIds: ["don@lid"], messageId: `m${Math.random()}`, text, quoted: null, ...over });
  const roomSay = (text: string) => say(text, { chatId: ROOM, senderId: "staff@lid" });
  const group = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
  const room = () => sent.filter((s) => s.chatId === ROOM).map((s) => s.text);
  return { desk, api, say, roomSay, group, room, store };
}

describe("the picked login survives a restart (TDIS, 2026-12-19)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00Z")); // Monday 11 AM Lagos, shift ends 5 PM
  });
  afterEach(() => vi.useRealTimers());
  const B = MB.replace("MB", "B");
  const memoryPicks = (): PickStore => {
    let saved = JSON.stringify({ shift: [], airlines: {} });
    return { load: () => JSON.parse(saved) as SavedPicks, save: (p) => void (saved = JSON.stringify(p)) };
  };
  const restart = (picks: PickStore) => setup([open], [], [], memoryWatchStore(), picks);
  const user = (t: ReturnType<typeof setup>) => (t.api.book.mock.calls[0] as unknown as [{ userId: string }] | undefined)?.[0].userId;

  it("kept until the shift ends, then asked again", async () => {
    const picks = memoryPicks();
    const a = restart(picks);
    await a.say(B);
    await a.roomSay("2");
    const b = restart(picks);
    await b.say(B);
    await vi.advanceTimersByTimeAsync(10);
    expect(user(b)).toBe("u-mohammed");
    expect(b.room()).toEqual([]);
    vi.setSystemTime(new Date("2026-12-21T16:01:00Z"));
    const c = restart(picks);
    await c.say(B);
    expect(c.api.book).not.toHaveBeenCalled();
    expect(c.room().at(-1)).toContain("Which login");
  });

  it('"change login", for all or one airline, is kept too', async () => {
    for (const change of ["change login", "change login United"]) {
      const picks = memoryPicks();
      const a = restart(picks);
      await a.say(B);
      await a.roomSay("2");
      await a.roomSay(change);
      const b = restart(picks);
      await b.say(B);
      expect(b.room().at(-1)).toContain("Which login");
      expect(picks.load().shift.length).toBe(change === "change login" ? 0 : 1);
    }
  });
});

describe("MB: monitor and book (TDIS, 2026-12-19)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("reads the commands", () => {
    expect(isMonitorTrigger(MB)).toBe(true);
    expect(isMonitorTrigger("mbappe scored")).toBe(false);
    expect(monitorCommand("MB stop")).toEqual({ kind: "stop", which: null });
    expect(monitorCommand("mb stop 2")).toEqual({ kind: "stop", which: 2 });
    expect(monitorCommand("MB list")).toEqual({ kind: "list" });
    expect(monitorCommand(MB)).toBeNull();
    expect(from12h("12:05 AM")).toBe("00:05");
    expect(from12h("07:10 PM")).toBe("19:10");
    expect(new Date(departsAt({ details, exact: "07:10" })).toISOString()).toBe("2026-12-24T06:10:00.000Z");
  });

  it("full flight: login asked once, watched, then booked with nobody asked when a seat opens", async () => {
    const t = setup([full], [full, open]);
    await t.say(MB);
    expect(t.room()[0]).toContain("monitor & book request");
    await t.roomSay("2");
    expect(t.group().at(-1)).toContain("Monitoring United ABV → LOS, Thu 24 Dec, 07:10 AM");
    expect(t.api.book).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(7 * MIN);
    expect(t.api.check).toHaveBeenCalledTimes(1);
    expect(t.api.book).not.toHaveBeenCalled();
    const asked = t.room().length;
    await vi.advanceTimersByTimeAsync(6 * MIN);
    expect(t.api.book).toHaveBeenCalledTimes(1);
    expect((t.api.book.mock.calls[0] as unknown as [{ userId: string; departureTime: string }])[0]).toMatchObject({ userId: "u-mohammed", departureTime: "07:10" });
    expect(t.room().length).toBe(asked);
    expect(t.group().at(-2)).toMatch(/^✅ Seat found: United ABV → LOS.*\n150,000\n/);
    expect(t.group().at(-1)).toBe("ABC123");
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(t.api.book).toHaveBeenCalledTimes(1);
    expect(t.store.load()).toEqual([]);
  });

  it("seats open already: an ordinary booking", async () => {
    const t = setup([open], []);
    await t.say(MB);
    expect(t.room()[0]).toContain("📋 United booking request");
    await t.roomSay("1");
    expect(t.api.book).toHaveBeenCalledTimes(1);
  });

  it("another flight in the same hour, or another cabin, is never booked instead", async () => {
    const other: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:50", label: "07:50 AM", price: "₦150,000" } };
    const t = setup([full], [other, full, { status: "none", request: details, soldOut: true }]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(t.api.check.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(t.api.book).not.toHaveBeenCalled();
  });

  it("the seat goes while booking: watched on, then booked", async () => {
    const t = setup([full], [open, open], [failed("SEAT_GONE: gone")]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(t.api.book).toHaveBeenCalledTimes(2);
    expect(t.group().at(-1)).toBe("ABC123");
  });

  it("not enough seats: the group is told once, and it goes on", async () => {
    const three = { ...details, passengers: ["A", "B", "C"].map((f) => ({ title: "Mr", firstName: f, lastName: "Okafor" })) };
    const short = failed("SEATS_SHORT:cabin:1:ECONOMY");
    const t = setup([{ ...full, request: three } as ReadResult], [open, open, open], [short, short]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(t.group().filter((x) => /but you need 3/.test(x)).length).toBe(1);
    expect(t.api.book).toHaveBeenCalledTimes(3);
    expect(t.group().at(-1)).toBe("ABC123");
  });

  it("split fares: the ones booked are never booked again", async () => {
    const two = { ...details, passengers: ["A", "B"].map((f) => ({ title: "Mr", firstName: f, lastName: "Okafor" })) };
    const t = setup([{ ...full, request: two } as ReadResult], [open, open], [failed("SEATS_SHORT:split:1:ECONOMY"), booked, failed("SEATS_SHORT:cabin:0:ECONOMY"), booked]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(30 * MIN);
    const names = t.api.book.mock.calls.map((c) => (c as unknown as [{ request: DeskRequestDetails }])[0].request.passengers.map((p) => p.firstName).join("+"));
    expect(names).toEqual(["A+B", "A", "B", "B"]);
  });

  it("any other failure stops the watch and tells the control room: no second try by itself", async () => {
    const t = setup([full], [open, open], [failed("The payment page did not load")]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(t.api.book).toHaveBeenCalledTimes(1);
    expect(t.room().at(-1)).toContain("The payment page did not load");
    expect(t.store.load()).toEqual([]);
  });

  it("a restart keeps the watch; one in the middle of booking is not booked again", async () => {
    const first = setup([full], []);
    await first.say(MB);
    await first.roomSay("2");
    const saved = first.store.load();
    const t = setup([], [open], [], memoryWatchStore(saved));
    t.desk.startWatching();
    await vi.advanceTimersByTimeAsync(8 * MIN);
    expect(t.api.book).toHaveBeenCalledTimes(1);

    const mid = setup([], [open], [], memoryWatchStore([{ ...saved[0], attempting: true }]));
    mid.desk.startWatching();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(mid.api.book).not.toHaveBeenCalled();
    expect(mid.room().at(-1)).toContain("check whether it was booked");
  });

  it("MB list, MB stop; another group's watch isn't touched", async () => {
    const t = setup([full], [open]);
    await t.say(MB);
    await t.roomSay("1");
    await t.say("MB stop", { chatId: "other@g.us" });
    expect(t.store.load().length).toBe(1);
    await t.say("mb list");
    expect(t.group().at(-1)).toContain("1. United ABV → LOS");
    await t.say("MB stop");
    expect(t.group().at(-1)).toContain("Stopped monitoring United ABV → LOS");
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(t.api.book).not.toHaveBeenCalled();
  });

  it("the same request twice is watched once", async () => {
    const t = setup([full, full], []);
    await t.say(MB);
    await t.roomSay("1");
    await t.say(MB);
    expect(t.group().at(-1)).toContain("Already monitoring");
    expect(t.store.load().length).toBe(1);
  });

  it("bare MB replying to a B request watches it", async () => {
    const t = setup([full], []);
    expect(await t.say("MB", { quoted: { messageId: "b1", text: MB.replace("MB", "B") } })).toBe(true);
    expect((t.api.read.mock.calls[0] as unknown as [string])[0]).toMatch(/^United ABV LOS/);
    expect(await t.say("MB")).toBe(false);
  });

  it("no time, whole day sold out: any flight that day", async () => {
    const anyTime = { ...details, time: null };
    const t = setup(
      [{ status: "none", request: anyTime, soldOut: true }],
      [{ status: "choose", request: anyTime, askedTime: null, flights: [{ departureTime: "07:10", label: "07:10 AM", price: null, offer: premium }, { departureTime: "13:00", label: "01:00 PM", price: "₦150,000" }] }]
    );
    await t.say(MB);
    await t.roomSay("1");
    expect(t.group().at(-1)).toContain("any time");
    await vi.advanceTimersByTimeAsync(8 * MIN);
    expect((t.api.book.mock.calls[0] as unknown as [{ departureTime: string }])[0].departureTime).toBe("13:00");
  });

  it("round trip: booked only when both ways have seats", async () => {
    const rt = { ...details, returnDate: "2026-12-28", returnTime: "16:00" };
    const back = { departureTime: "16:00", label: "04:00 PM", price: "₦150,000" };
    const outFull: ReadResult = { status: "ready", request: rt, flight: (full as { flight: object }).flight as never, returnFlight: back };
    const both: ReadResult = { status: "ready", request: rt, flight: (open as { flight: object }).flight as never, returnFlight: back };
    const t = setup([outFull], [outFull, { ...both, returnFlight: { ...back, price: null, offer: premium } } as ReadResult, both]);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(14 * MIN);
    expect(t.api.book).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6 * MIN);
    expect((t.api.book.mock.calls[0] as unknown as [object])[0]).toMatchObject({ departureTime: "07:10", returnTime: "16:00" });
  });

  it("the flight leaves with no seat: the group is told, the watch ends", async () => {
    vi.setSystemTime(new Date("2026-12-24T05:55:00Z"));
    const t = setup([full], []);
    await t.say(MB);
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(t.group().at(-1)).toContain("Monitoring has ended");
    expect(t.store.load()).toEqual([]);
  });
});
