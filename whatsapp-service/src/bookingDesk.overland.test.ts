import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, overlandCaption, overlandCommand, type DeskApi, type DeskJob, type DeskMessage, type ReadResult } from "./bookingDesk";

// Overland (TDIS, 2026-12-24): booked on a TDIS computer, two pictures, ₦1,000 extra.
const GROUP = "dons@g.us";
const ROOM = "room@g.us";
const request = { airline: "OVERLAND", origin: "AKR", destination: "ABV", date: "2099-01-02", time: null, passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor", dateOfBirth: "1985-05-04" }], phone: "08031234567", email: "j@x.com" };
const ready = { status: "ready", request, flight: { departureTime: "", label: "the day's flight" } } as ReadResult;
const held: DeskJob = { status: "SUCCESS", result: { pnr: "29977E62", totalPayable: 280571.4, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", screenshot2Url: "/s?part=2" } };

function setup(jobs: DeskJob[], sendImages?: (chatId: string, images: Buffer[], caption?: string) => Promise<void>) {
  const sent: { chatId: string; text: string; image?: string }[] = [];
  const api = {
    read: vi.fn(async () => ready),
    logins: vi.fn(async () => [{ userId: "u1", name: "Mohammed" }]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    job: vi.fn(async () => (jobs.length > 1 ? jobs.shift()! : jobs[0]!)),
    screenshot: vi.fn(async (url: string) => Buffer.from(url)),
  } as unknown as DeskApi;
  const desk = new BookingDesk(
    api,
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async (chatId, b, caption) => void sent.push({ chatId, text: caption ?? "", image: b.toString() }), groupName: async () => "Don's group", ...(sendImages ? { sendImages } : {}) },
    { get: () => ROOM, set: () => true }
  );
  const say = (text: string) => { const m: DeskMessage = { chatId: GROUP, isGroup: true, senderId: "don@lid", senderIds: ["don@lid"], messageId: `m${Math.random()}`, text, quoted: null }; return desk.handle(m); };
  return { sent, api, say, desk };
}

describe("Overland bookings", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends two pictures, the fare plus 1,000, then the reference", async () => {
    const { sent, say } = setup([held]);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.filter((s) => s.chatId === GROUP).slice(1)).toEqual([
      { chatId: GROUP, text: "281,571.4, kindly note that Overland booking attracts 1k extra. Also confirm pax itinerary before advising issuance.", image: "/s" },
      { chatId: GROUP, text: "", image: "/s?part=2" },
      { chatId: GROUP, text: "29977E62" },
    ]);
    expect(overlandCaption(null)).toMatch(/^Kindly note/);
  });

  it("sends them together when it can, and one after the other when that fails", async () => {
    const album = vi.fn(async () => {});
    const { sent, say } = setup([held], album);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    await vi.advanceTimersByTimeAsync(6000);
    expect(album).toHaveBeenCalledWith(GROUP, [Buffer.from("/s"), Buffer.from("/s?part=2")], overlandCaption(280571.4));
    expect(sent.filter((x) => x.image)).toEqual([]);
    expect(sent.at(-1)!.text).toBe("29977E62");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = setup([held], async () => { throw new Error("no album"); });
    await b.say("B Overland AKR ABV 2 Jan Mr John Okafor");
    await vi.advanceTimersByTimeAsync(6000);
    quiet.mockRestore();
    expect(b.sent.filter((x) => x.image).map((x) => x.image)).toEqual(["/s", "/s?part=2"]);
  });

  it("security check: the control room is told once, reminded once, and the booking carries on", async () => {
    const jobs: DeskJob[] = [{ status: "RUNNING", securityCheck: { since: "t1", code: "OF-7F3K", worker: "OFFICE-PC", handler: null } }];
    const { sent, say } = setup(jobs);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    const room = () => sent.filter((s) => s.chatId === ROOM).map((s) => s.text);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(room()).toHaveLength(1);
    expect(room()[0]).toContain("Waiting for human check");
    expect(room()[0]).toContain("AKR → ABV");
    expect(room()[0]).toContain('send "take OF-7F3K"');
    await vi.advanceTimersByTimeAsync(12 * 60_000);
    expect(room()).toHaveLength(2);
    jobs[0] = { status: "RUNNING", securityCheck: { since: "t1", code: "OF-7F3K", handler: "Florence" } };
    await vi.advanceTimersByTimeAsync(4000);
    jobs[0] = held;
    await vi.advanceTimersByTimeAsync(4000);
    expect(room().at(-1)).toContain("Human check completed (Florence)");
    expect(room()).toHaveLength(3);
    expect(sent.at(-1)!.text).toBe("29977E62");
  });

  it("no such time: the group picks from Overland's flights, and that one is booked", async () => {
    const jobs: DeskJob[] = [{ status: "FAILED", error: { detail: 'OVERLAND_CHOOSE {"leg":"outbound","asked":null,"flights":[{"departureTime":"07:00","price":"₦250,000"},{"departureTime":"11:35","price":null}]}' } }];
    const { sent, say, api } = setup(jobs);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent.at(-1)!.text).toContain("1. 07:00 AM – ₦250,000\n2. 11:35 AM");
    expect(sent.some((s) => s.chatId === ROOM)).toBe(false);
    jobs[0] = held;
    await say("2");
    await vi.advanceTimersByTimeAsync(4000);
    expect(api.book).toHaveBeenLastCalledWith(expect.objectContaining({ departureTime: "11:35" }));
    expect(sent.at(-1)!.text).toBe("29977E62");
  });

  it("sold out: the group hears it, with the other cabin", async () => {
    const { sent, say } = setup([{ status: "FAILED", error: { detail: 'OVERLAND_NONE {"leg":"outbound","why":"sold out; Premium Flex is open on the 11:35 at ₦400,000"}' } }]);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent.at(-1)).toMatchObject({ chatId: GROUP, text: expect.stringContaining("Premium Flex is open on the 11:35 at ₦400,000") });
  });

  it("take, taken and status from the control room; a group can't", async () => {
    const { sent, api, desk } = setup([held]);
    const verification = vi.fn(async (_: unknown): Promise<object> => ({ result: "yours", handler: "Florence", worker: "OFFICE-PC" }));
    (api as unknown as { verification: unknown }).verification = verification;
    const from = (chatId: string, text: string, quoted = "") => desk.handle({ chatId, isGroup: true, senderId: "f@lid", senderIds: [chatId, "f@lid", "2348011111111@s.whatsapp.net"], senderName: "Florence", messageId: "x", text, quoted: quoted ? { messageId: "n", text: quoted } : null });
    await from(ROOM, "take of-7f3k");
    expect(verification).toHaveBeenLastCalledWith({ action: "claim", code: "OF-7F3K", staff: { id: "2348011111111@s.whatsapp.net", name: "Florence" } });
    expect(sent.at(-1)!.text).toContain("Florence has check OF-7F3K");
    verification.mockResolvedValueOnce({ result: "taken", handler: "Musa" });
    await from(ROOM, "Take", 'send "take OF-7F3K" before starting');
    expect(sent.at(-1)!.text).toContain("Musa already has check OF-7F3K");
    verification.mockResolvedValueOnce({ bookings: [{ code: "OF-7F3K", status: "Awaiting staff", handler: "Florence", name: "John Okafor", route: "AKR → ABV", date: "2099-01-02", pnr: null }] });
    await from(ROOM, "overland status");
    expect(sent.at(-1)!.text).toContain("*Awaiting staff* (Florence)\nJohn Okafor, AKR → ABV");
    await from(GROUP, "take OF-7F3K");
    expect(verification).toHaveBeenCalledTimes(3);
    for (const t of ["take", "take care", "take it now", "release"]) expect(overlandCommand(t)).toBeNull();
  });
});
