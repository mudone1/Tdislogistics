import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookingDesk, mayBeRequest, withoutTimeLimit, type DeskApi, type DeskMessage, type ReadResult } from "./bookingDesk";

const CAPTION = "150,000\n*Kindly confirm the itinerary before advising issuance*\n*Ticket time limit: Sat 26 Dec, 4:14 PM*";

function setup(timeLimit: string | null, airline = "UNITED") {
  const details = {
    airline, origin: "ABV", destination: "LOS", date: "2099-01-02", time: "07:00",
    passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }], phone: "08031234567", email: "j@e.com",
  };
  const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } };
  const sent: string[] = [];
  const api = {
    read: vi.fn(async (_text: string) => ready),
    logins: vi.fn(async () => [{ userId: "u1", name: "Florence" }]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    job: vi.fn(async () => ({ status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 150000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", timeLimit } })),
    screenshot: vi.fn(async () => Buffer.from("png")),
  };
  const add = async (chatId: string, text: string) => void (chatId === "g@g.us" && sent.push(text));
  const desk = new BookingDesk(
    api as unknown as DeskApi,
    { sendText: add, sendImage: (chatId, _b, caption) => add(chatId, caption ?? ""), groupName: async () => "Group" },
    { get: () => "room@g.us", set: () => true }
  );
  const say = (text: string, over: Partial<DeskMessage> = {}) =>
    desk.handle({ chatId: "g@g.us", isGroup: true, senderId: "s@lid", senderIds: ["s@lid"], messageId: text, text, quoted: null, ...over });
  return { api, sent, say };
}

describe("ticket time limit with the hold picture (TDIS, 2026-12-25)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("under the issuance reminder; nothing extra when the airline gives none", async () => {
    const s = setup("Sat 26 Dec, 4:14 PM");
    await s.say("B United ABV LOS 2 Jan 7am Mr John Okafor");
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.sent).toEqual(["Copy", CAPTION, "ABC123"]);
    const none = setup(null);
    await none.say("B United ABV LOS 2 Jan 7am Mr John Okafor");
    await vi.advanceTimersByTimeAsync(5000);
    expect(none.sent[1]).toBe("150,000\n*Kindly confirm the itinerary before advising issuance*");
  });

  it("ValueJet: the seat may still be taken; a reply to the picture never reads that note", async () => {
    const note = "*Note: ValueJet seat may still be taken if not issued in time. We will reconfirm ticket validity once you give a go-ahead.*";
    const s = setup("Sat 26 Dec, 4:14 PM", "VALUEJET");
    await s.say("B ValueJet ABV LOS 2 Jan 7am Mr John Okafor");
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.sent).toEqual(["Copy", `${CAPTION}\n${note}`, "ABC123"]);
    expect(withoutTimeLimit(`${CAPTION}\n${note}`)).toBe("150,000\n*Kindly confirm the itinerary before advising issuance*");
  });

  it("a reply to the picture never takes it for the travel date", async () => {
    expect(withoutTimeLimit(CAPTION)).toBe("150,000\n*Kindly confirm the itinerary before advising issuance*");
    expect(withoutTimeLimit("ABV LOS 2 Jan\nMr John Okafor")).toBe("ABV LOS 2 Jan\nMr John Okafor");
    expect(mayBeRequest(withoutTimeLimit(CAPTION))).toBe(false);
    const s = setup(null);
    await s.say("B 3 Jan 9am", { quoted: { messageId: "pic", text: CAPTION } });
    expect(s.api.read.mock.calls[0]!.join(" ")).not.toContain("26 Dec");
    const c = setup(null);
    expect(await c.say("copy", { quoted: { messageId: "pic", text: CAPTION } })).toBe(false);
    expect(c.api.read).not.toHaveBeenCalled();
  });
});
