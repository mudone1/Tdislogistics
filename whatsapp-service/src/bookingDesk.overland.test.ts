import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, overlandCaption, type DeskApi, type DeskJob, type DeskMessage, type ReadResult } from "./bookingDesk";

// Overland (TDIS, 2026-12-24): booked on a TDIS computer, two pictures, ₦1,000 extra.
const GROUP = "dons@g.us";
const ROOM = "room@g.us";
const request = { airline: "OVERLAND", origin: "AKR", destination: "ABV", date: "2099-01-02", time: null, passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor", dateOfBirth: "1985-05-04" }], phone: "08031234567", email: "j@x.com" };
const ready = { status: "ready", request, flight: { departureTime: "", label: "the day's flight" } } as ReadResult;
const held: DeskJob = { status: "SUCCESS", result: { pnr: "29977E62", totalPayable: 280571.4, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", screenshot2Url: "/s?part=2" } };

function setup(jobs: DeskJob[]) {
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
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async (chatId, b, caption) => void sent.push({ chatId, text: caption ?? "", image: b.toString() }), groupName: async () => "Don's group" },
    { get: () => ROOM, set: () => true }
  );
  const say = (text: string) => { const m: DeskMessage = { chatId: GROUP, isGroup: true, senderId: "don@lid", senderIds: ["don@lid"], messageId: `m${Math.random()}`, text, quoted: null }; return desk.handle(m); };
  return { sent, api, say };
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

  it("security check: the control room is told once, reminded once, and the booking carries on", async () => {
    const jobs: DeskJob[] = [{ status: "RUNNING", securityCheck: { since: "t1" } }];
    const { sent, say } = setup(jobs);
    await say("B Overland AKR ABV 2 Jan Mr John Okafor");
    const room = () => sent.filter((s) => s.chatId === ROOM).map((s) => s.text);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(room()).toHaveLength(1);
    expect(room()[0]).toContain("Waiting for human check");
    expect(room()[0]).toContain("AKR → ABV");
    await vi.advanceTimersByTimeAsync(12 * 60_000);
    expect(room()).toHaveLength(2);
    jobs[0] = held;
    await vi.advanceTimersByTimeAsync(4000);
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
});
