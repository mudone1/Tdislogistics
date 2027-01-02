import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BookingDesk, TICKETERS_GROUP, filePayStore, takeSeats, mostPerBooking, airlineInText, isOpenTicketTrigger, isUsfQuote, isResetCommand, isChatter, pnrIn, isBareTrigger, isBookingTrigger, stripTrigger, REMINDER_MS, type DeskApi, type DeskMessage, type PayStore, type ReadResult } from "./bookingDesk";

const GROUP = "dons@g.us";
const ROOM = "room@g.us";
const ADMIN = "2348140962303@s.whatsapp.net";

const details = {
  airline: "UNITED",
  origin: "ABV",
  destination: "LOS",
  date: "2099-01-02",
  time: "07:00",
  passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }],
  phone: "08031234567",
  email: "john@example.com",
};

function setup(readResults: ReadResult[], payStore: PayStore | null = null) {
  const sent: { chatId: string; text: string; image?: boolean }[] = [];
  let room: string | null = ROOM;
  const api: DeskApi = {
    read: vi.fn(async () => readResults.shift()!),
    logins: vi.fn(async () => [
      { userId: "u-florence", name: "Florence" },
      { userId: "u-mohammed", name: "Mohammed" },
    ]),
    book: vi.fn(async () => ({ jobId: "job1", status: "PENDING" })),
    job: vi.fn(async () => ({ status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 150000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } })),
    screenshot: vi.fn(async () => Buffer.from("png")),
    readPnr: vi.fn(async () => ({ pnr: "SJZYUR", airline: "VALUEJET" as string | null, surnames: ["JACKRICH"], flights: [] as { from: string; to: string; date: string | null; time: string | null }[] })),
    readReschedule: vi.fn(async (text: string) => ({
      origin: /JOS-ABV/.test(text) ? "JOS" : null,
      destination: /JOS-ABV/.test(text) ? "ABV" : null,
      date: "2026-12-20",
      time: /12:20/.test(text) ? "12:20" : null,
      sameTime: /same time/.test(text),
      leg: null as "outbound" | "return" | null,
    })),
    airlineOf: vi.fn(async () => "VALUEJET" as string | null),
    reschedule: vi.fn(async () => ({ status: "quote" as "quote" | "done", amount: 984000, screenshot: Buffer.from("png") as Buffer | null })),
    openTicket: vi.fn(async (input: { pnr: string }) => ({ pnr: input.pnr, flights: ["1 VK321 D 13DEC SU PHCABV HK1"], screenshot: Buffer.from("png") })),
  };
  const desk = new BookingDesk(
    api,
    {
      sendText: async (chatId, text) => void sent.push({ chatId, text }),
      sendImage: async (chatId, _b, caption) => void sent.push({ chatId, text: caption ?? "", image: true }),
      groupName: async () => "Don's group",
    },
    {
      get: () => room,
      set: (chatId, ids) => {
        if (!ids.includes(ADMIN)) return false;
        room = chatId;
        return true;
      },
    },
    null,
    null,
    null,
    payStore
  );
  const say = (text: string, over: Partial<DeskMessage> = {}) =>
    desk.handle({ chatId: GROUP, isGroup: true, senderId: "don@lid", senderIds: ["don@lid"], messageId: `m${Math.random()}`, text, quoted: null, ...over });
  return { desk, api, sent, say, roomSay: (text: string) => say(text, { chatId: ROOM, senderId: "staff@lid" }) };
}

describe("trigger words", () => {
  it("B with a request", () => {
    expect(isBookingTrigger("B United Abuja to Lagos tomorrow 7am")).toBe(true);
    expect(isBookingTrigger("b: united abv los")).toBe(true);
    expect(isBookingTrigger("Book me united")).toBe(false);
    expect(isBookingTrigger("B")).toBe(false);
    expect(isBareTrigger("B")).toBe(true);
    expect(stripTrigger("B United ABV LOS")).toBe("United ABV LOS");
  });
});

describe("booking desk", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("copy, control room pick, booking, screenshot to the group", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    expect(await say("B United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com")).toBe(true);
    expect(sent[0]).toEqual({ chatId: GROUP, text: "Copy" });
    const ask = sent.find((s) => s.chatId === ROOM)!;
    expect(ask.text).toContain("United booking request — Don's group");
    expect(ask.text).toContain("1. Florence\n2. Mohammed");

    expect(await roomSay("2")).toBe(true);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-mohammed", departureTime: "07:10" }));
    await vi.advanceTimersByTimeAsync(6000);
    const done = sent.find((s) => s.image)!;
    expect(done.chatId).toBe(GROUP);
    expect(done.text).toBe("150,000\n*Kindly confirm the itinerary before advising issuance*");
    // nothing about the booking failure or staff goes to the customer
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy", done.text, "ABC123"]);
  });

  it("asks for missing details, then the same sender fills them in", async () => {
    const { sent, say, api } = setup([
      { status: "missing", missing: ["phone number", "email address"], request: { ...details, phone: null, email: null } },
      { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } },
    ]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor");
    expect(sent[1].text).toBe("Please send:\n• phone number\n• email address");
    expect(await say("thanks", { senderId: "someone-else@lid" })).toBe(false);
    await say("08031234567 john@example.com");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[1][0]).toContain("08031234567 john@example.com");
    expect(sent.some((s) => s.chatId === ROOM)).toBe(true);
  });

  it("Overland's NIN: 6 digits alone answer it (TDIS, 2026-12-31)", async () => {
    const { say, api } = setup([
      { status: "missing", missing: ["last 6 digits of NIN for John Okafor"], request: details },
      { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } },
    ]);
    await say("B Overland LOS ILR 2 Jan 7am Mr John Okafor 08031234567 john@example.com");
    expect(await say("ok 12345")).toBe(false);
    expect(await say("345678")).toBe(true);
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[1][0]).toContain("345678");
  });

  it("lists times when the asked one isn't there; a number picks", async () => {
    const { sent, say } = setup([
      {
        status: "choose",
        request: details,
        askedTime: "07:00 AM",
        flights: [
          { departureTime: "08:15", label: "08:15 AM" },
          { departureTime: "11:10", label: "11:10 AM" },
        ],
      },
    ]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    expect(sent[1].text).toBe("No seats left on the 07:00 AM United flight. Available:\n\n1. 08:15 AM\n2. 11:10 AM\n\nReply with the number or the time.");
    expect(await say("2")).toBe(true);
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("11:10 AM");
  });

  it("round trip: both flights go to the control room and the booking", async () => {
    const trip = { ...details, returnDate: "2099-01-05", returnTime: "16:00" };
    const { sent, say, roomSay, api } = setup([
      { status: "ready", request: trip, flight: { departureTime: "07:10", label: "07:10 AM" }, returnFlight: { departureTime: "16:00", label: "04:00 PM" } },
    ]);
    await say("B United ABV LOS 2 Jan 7am return LOS ABV 5 Jan 4pm, Mr John Okafor, 0803, j@x.com");
    const ask = sent.find((s) => s.chatId === ROOM)!.text;
    expect(ask).toContain("ABV → LOS");
    expect(ask).toMatch(/LOS → ABV · \w+ 5 Jan · 04:00 PM \(return\)/);
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "07:10", returnTime: "16:00" }));
  });

  it("round trip: pick the outbound, then the return", async () => {
    const trip = { ...details, time: null, returnDate: "2099-01-05", returnTime: null };
    const out = { departureTime: "07:10", label: "07:10 AM" };
    const { sent, say, roomSay, api } = setup([
      { status: "choose", leg: "outbound", request: trip, askedTime: null, flights: [out, { departureTime: "12:15", label: "12:15 PM" }] },
      { status: "choose", leg: "return", request: trip, askedTime: null, flight: out, flights: [{ departureTime: "09:00", label: "09:00 AM" }, { departureTime: "16:00", label: "04:00 PM" }] },
    ]);
    await say("B United ABV LOS 2 Jan return 5 Jan, Mr John Okafor, 0803, j@x.com");
    expect(sent[1].text).toContain("United times:");
    await say("1");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[1][1]).toBe("07:10");
    expect(sent.find((s) => s.text.includes("return (LOS → ABV"))!.text).toContain("2. 04:00 PM");
    await say("2");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "07:10", returnTime: "16:00" }));
  });

  it("not enough seats on the cheapest fare: books those first, then the rest, each picture with its count (TDIS, 2026-12-22)", async () => {
    const four = { ...details, passengers: ["A", "B", "C", "D"].map((n) => ({ title: "Mr", firstName: n, lastName: "Okafor" })) };
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: four, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    const jobs: Record<string, { status: string; result?: unknown; error?: unknown }> = {
      j1: { status: "FAILED", error: { message: "Booking failed", detail: "SEATS_SHORT:split:2:ECONOMY — only 2 on the cheapest economy fare" } },
      j2: { status: "SUCCESS", result: { pnr: "AAA111", totalPayable: 100000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/a" } },
      j3: { status: "SUCCESS", result: { pnr: "BBB222", totalPayable: 120000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/b" } },
    };
    let n = 0;
    api.book = vi.fn(async () => ({ jobId: `j${++n}`, status: "PENDING" }));
    api.job = vi.fn(async (id: string) => jobs[id] as never);
    await say("B United ABV LOS 2 Jan 7am, Mr A Okafor, Mr B Okafor, Mr C Okafor, Mr D Okafor, 0803, j@x.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(20000);
    const booked = (api.book as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].request.passengers.map((p: { firstName: string }) => p.firstName).join(""));
    expect(booked).toEqual(["ABCD", "AB", "CD"]);
    const group = sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
    expect(group).toEqual([
      "Copy",
      "100,000\n2 pax booked\n*Kindly confirm the itinerary before advising issuance*",
      "AAA111",
      "120,000\n2 pax booked\n*Kindly confirm the itinerary before advising issuance*",
      "BBB222",
    ]);
    expect(sent.filter((s) => s.chatId === ROOM && s.text.includes("❌"))).toEqual([]);
  });

  const party = (names: string, over = {}) => ({ ...details, ...over, passengers: [...names].map((n) => ({ title: "Mr", firstName: n, lastName: "Okafor" })) });
  const held = (pnr: string) => ({ status: "SUCCESS", result: { pnr, totalPayable: 100000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/a" } });
  const short = (n: number) => ({ status: "FAILED", error: { message: "x", detail: `SEATS_SHORT:split:${n}:ECONOMY` } });
  async function bookParty(request: typeof details, jobs: unknown[]) {
    const t = setup([{ status: "ready", request, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    let n = 0;
    t.api.book = vi.fn(async () => ({ jobId: String(n++), status: "PENDING" }));
    t.api.job = vi.fn(async (id: string) => (jobs[Number(id)] ?? held(`PNR${id}`)) as never);
    await t.say("B United ABV LOS 2 Jan 7am, Mr A Okafor, 0803, j@x.com");
    await t.roomSay("1");
    await vi.advanceTimersByTimeAsync(60000);
    const booked = () => (t.api.book as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].request.passengers.map((p: { firstName: string }) => p.firstName).join(""));
    return { ...t, booked };
  }

  it("United premium and business: two passengers per booking (TDIS, 2026-12-24)", async () => {
    expect((await bookParty(party("ABCD", { cabin: "BUSINESS" }), [])).booked()).toEqual(["AB", "CD"]);
    expect((await bookParty(party("ABC", { cabin: "PREMIUM" }), [])).booked()).toEqual(["AB", "C"]);
    expect((await bookParty(party("ABCD"), [])).booked()).toEqual(["ABCD"]);
    expect(mostPerBooking({ airline: "ENUGU", cabin: "BUSINESS" })).toBe(Infinity);
    expect(mostPerBooking({ airline: "UNITED", cabin: "ECONOMY", returnDate: "2099-01-05", returnCabin: "PREMIUM" })).toBe(2);
  });

  it("one seat at the lowest price each time: booked one by one, nobody twice", async () => {
    expect((await bookParty(party("ABC"), [short(1), held("P1"), short(1)])).booked()).toEqual(["ABC", "A", "BC", "B", "C"]);
    // A seat went between the two looks: fewer the second time.
    expect((await bookParty(party("ABC"), [short(2), short(1)])).booked()).toEqual(["ABC", "AB", "A", "BC"]);
  });

  it("a failure after some are held: the control room hears who is left, and reset books only them", async () => {
    const t = await bookParty(party("ABC"), [short(1), held("P1"), { status: "FAILED", error: { message: "The page did not load" } }]);
    expect(t.booked()).toEqual(["ABC", "A", "BC"]);
    expect(t.sent.filter((s) => s.chatId === ROOM).at(-1)!.text).toContain("Not booked yet: B Okafor, C Okafor.");
    await t.roomSay("reset");
    await vi.advanceTimersByTimeAsync(20000);
    expect(t.booked()).toEqual(["ABC", "A", "BC", "BC"]);
  });

  it("a child is never left without an adult", () => {
    const p = [{ name: "A1" }, { name: "A2" }, { name: "C1", type: "CHILD" as const }, { name: "C2", type: "CHILD" as const }];
    const { group, left } = takeSeats(p, 2);
    expect(group.map((x) => x.name)).toEqual(["A1", "C1"]);
    expect(left.map((x) => x.name)).toEqual(["A2", "C2"]);
  });

  it("one adult and two children: the children go on their own ticket, as children, where the airline allows it (TDIS, 2026-12-28)", async () => {
    const p = [{ name: "A1" }, { name: "C1", type: "CHILD" as const }, { name: "C2", type: "CHILD" as const }, { name: "I1", type: "INFANT" as const }];
    expect(takeSeats(p, 1).group.map((x) => x.name)).toEqual(["A1", "I1"]); // the infant stays with the adult
    expect(takeSeats(p, 1, false)).toEqual({ group: p, left: [] });
    const family = (airline: string) => {
      const f = party("ABC", { airline });
      f.passengers.slice(1).forEach((c) => Object.assign(c, { type: "CHILD", dateOfBirth: "2022-07-23" }));
      return f;
    };
    const arik = await bookParty(family("ARIK"), [short(1)]);
    expect(arik.booked()).toEqual(["ABC", "A", "BC"]);
    expect((arik.api.book as ReturnType<typeof vi.fn>).mock.calls[2][0].request.passengers.map((x: { type?: string }) => x.type)).toEqual(["CHILD", "CHILD"]);
    // United's site needs an adult on every ticket. Told to split all the same: staff are asked, not round and round.
    const united = await bookParty(family("UNITED"), [short(1)]);
    expect(united.booked()).toEqual(["ABC"]);
    expect(united.sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
  });

  it("not enough seats in the cabin: books nothing and asks to readjust", async () => {
    const three = { ...details, passengers: ["A", "B", "C"].map((n) => ({ title: "Mr", firstName: n, lastName: "Okafor" })) };
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: three, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    api.job = vi.fn(async () => ({ status: "FAILED", error: { message: "x", detail: "SEATS_SHORT:cabin:2:ECONOMY — only 2 seat(s) in economy" } }) as never);
    await say("B United ABV LOS 2 Jan 7am, Mr A Okafor, Mr B Okafor, Mr C Okafor, 0803, j@x.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10000);
    expect(api.book).toHaveBeenCalledTimes(1);
    expect(sent.filter((s) => s.chatId === GROUP).pop()!.text).toBe(
      "Only 2 passengers available on economy on this flight.\nKindly readjust the booking: resend it with how many passengers to book on economy and how many on premium or business."
    );
  });

  it("reminds twice, then cancels; replying B starts it again", async () => {
    const ready = { status: "ready" as const, request: details, flight: { departureTime: "07:00", label: "07:00 AM" } };
    const { sent, say } = setup([ready, ready]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com", { messageId: "orig" });
    await vi.advanceTimersByTimeAsync(REMINDER_MS);
    await vi.advanceTimersByTimeAsync(REMINDER_MS);
    await vi.advanceTimersByTimeAsync(REMINDER_MS);
    const room = sent.filter((s) => s.chatId === ROOM).map((s) => s.text.split("\n")[0]);
    expect(room).toEqual(["📋 United booking request — Don's group", "⏰ Reminder 1/2", "⏰ Reminder 2/2", "❌ Booking cancelled — no login picked."]);

    expect(await say("B", { quoted: { messageId: "orig", text: "" } })).toBe(true);
    expect(sent.filter((s) => s.chatId === ROOM).length).toBe(5);
  });

  it("failures go to the control room only", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } }]);
    (api.job as ReturnType<typeof vi.fn>).mockResolvedValue({ status: "FAILED", error: { message: "Login failed" } });
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
    expect(sent.at(-1)).toEqual({ chatId: ROOM, text: "❌ United booking for Don's group failed (Florence's login): Login failed" });
  });

  it("set control room only from the admin number", async () => {
    const { say } = setup([]);
    const sentBefore = await say("set control room", { chatId: "other@g.us", senderIds: ["x@lid"] });
    expect(sentBefore).toBe(true);
  });
});

describe("booking desk: where requests come from", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a bare B replying to a message without B books from that message", async () => {
    const { sent, say, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    const text = "United Abuja to Lagos 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com";
    expect(await say("B", { quoted: { messageId: "orig", text } })).toBe(true);
    expect(sent[0]).toEqual({ chatId: GROUP, text: "Copy" });
    expect(api.read).toHaveBeenCalledWith(text, undefined, undefined);
    expect(sent.some((s) => s.chatId === ROOM && s.text.includes("Which login"))).toBe(true);
  });

  describe("a message edited after it was first booked (TDIS, 2027-01-02)", () => {
    const old = "United Abuja to Lagos 2 Jan 7am, Mr Amina Bello, 08031234567, amina@example.com";
    const now = old.replace("Mr Amina", "Mrs Amina");
    const res = () => ({ status: "ready" as const, request: details, flight: { departureTime: "07:10", label: "07:10 AM" } });
    const last = (api: { read: { mock: { calls: unknown[][] } } }) => api.read.mock.calls.at(-1)!;
    const q = (text: string, messageId = "orig", senderId = "them@lid") => ({ quoted: { messageId, text, senderId } });

    it("B again books what it says now", async () => {
      const { say, api } = setup([res(), res()]);
      await say("B", q(old));
      await say("B", q(now));
      expect(last(api)).toEqual([now, undefined, undefined]);
    });
    it("also when the tag still carries the old text, and when it was never booked before", async () => {
      const { say, api, desk } = setup([res(), res()]);
      desk.edited("orig", now, "them@lid");
      await say("B", q(old));
      expect(last(api)[0]).toBe(now);
      await say("B", q(old));
      expect(last(api)[0]).toBe(now);
    });
    it("a request written with B", async () => {
      const { say, api, desk } = setup([res(), res()]);
      await say(`B ${old}`, { messageId: "orig" });
      desk.edited("orig", `B ${now}`, "them@lid");
      await say("B", q(`B ${old}`));
      expect(last(api)[0]).toBe(now);
    });
    it("only its own sender's edit counts", async () => {
      const { say, api, desk } = setup([res()]);
      desk.edited("orig", now, "other@lid");
      await say("B", q(old));
      expect(last(api)[0]).toBe(old);
    });
    it("a correction that was edited, and the request under it", async () => {
      const { say, api, desk } = setup([res(), res(), res()]);
      await say("B 3 Jan", { ...q(old), messageId: "fix" });
      await say("B", q("B 4 Jan", "fix"));
      expect(JSON.stringify(last(api))).toContain("4 Jan");
      expect(JSON.stringify(last(api))).not.toContain("3 Jan");
      desk.edited("orig", now, "them@lid");
      await say("B", q("B 4 Jan", "fix"));
      expect(last(api)[0]).toBe(now);
    });
    it("a tag that comes without its text: the text kept from the first B", async () => {
      const { say, api } = setup([res(), res()]);
      await say("B", q(old));
      await say("B", q(""));
      expect(last(api)[0]).toBe(old);
    });
  });

  it("a request sent in the control room itself works there", async () => {
    const { sent, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    expect(await roomSay("B United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com")).toBe(true);
    expect(sent[0]).toEqual({ chatId: ROOM, text: "Copy" });
    expect(await roomSay("1")).toBe(true);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-florence" }));
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.find((s) => s.image)?.chatId).toBe(ROOM);
  });

  it("a bare B with nothing tagged is left alone", async () => {
    const { say } = setup([]);
    expect(await say("B")).toBe(false);
  });
});

describe("open tkt (ValueJet)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("trigger and PNR", () => {
    expect(isOpenTicketTrigger("open tkt")).toBe(true);
    expect(isOpenTicketTrigger("Open TKT SJZYUR")).toBe(true);
    expect(isOpenTicketTrigger("open ticket please")).toBe(true);
    expect(isOpenTicketTrigger("can you open the ticket")).toBe(false);
    expect(pnrIn("PNR: sjzyur")).toBe("SJZYUR");
    expect(pnrIn("ValueJet TICKET for ABUJA, ref MIIBMR")).toBe("MIIBMR");
    expect(pnrIn("no code here")).toBeNull();
  });

  it("PNR in the message: control room picks the login, the result goes to the group", async () => {
    const { sent, say, roomSay, api } = setup([]);
    await say("open tkt SJZYUR");
    expect(sent[0]).toEqual({ chatId: GROUP, text: "Copy" });
    const ask = sent.find((s) => s.chatId === ROOM)!.text;
    expect(ask).toContain("🎫 ValueJet open ticket — Don's group\nPNR: SJZYUR");
    expect(api.logins).toHaveBeenCalledWith("VALUEJET");
    await roomSay("2");
    await vi.advanceTimersByTimeAsync(10);
    expect(api.openTicket).toHaveBeenCalledWith({ userId: "u-mohammed", pnr: "SJZYUR" });
    expect(sent.find((s) => s.image)).toEqual({ chatId: GROUP, text: "Ticket opened as requested", image: true });
  });

  it("replying to the ticket picture reads the PNR from it", async () => {
    const { sent, say, api } = setup([]);
    await say("open tkt", { quoted: { messageId: "pic", text: "" }, quotedMedia: async () => ({ buffer: Buffer.from("jpg"), mimeType: "image/jpeg" }) });
    expect(api.readPnr).toHaveBeenCalled();
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("PNR: SJZYUR");
  });

  it("other airlines: the bot stays quiet for the staff", async () => {
    expect(airlineInText("United ticket ABC123")).toBe("UNITED");
    expect(airlineInText("VK321 PHC-ABV")).toBe("VALUEJET");
    expect(airlineInText("B Air Peace LOS-ABV 20 Jan")).toBe("AIRPEACE");
    expect(airlineInText("P4 7120 tomorrow")).toBe("AIRPEACE");
    expect(airlineInText("Mr Peace Okafor ABV-LOS")).toBeNull();
    expect(airlineInText("B Aero LOS-ABV 10 Jan")).toBe("AERO");
    expect(airlineInText("B Ibom Air LOS-ABV")).toBe("IBOM");
    expect(airlineInText("QI 556 tomorrow")).toBe("IBOM");
    expect(airlineInText("B Arik LOS-ABV")).toBe("ARIK");
    expect(airlineInText("Mrs Arike Bello ABV-LOS")).toBeNull();
    const { sent, say, api } = setup([]);
    await say("open tkt", { quoted: { messageId: "q", text: "United Nigeria PNR AGXLQO" } });
    api.airlineOf = vi.fn(async () => "ENUGU");
    await say("open tkt AGXLQO");
    api.airlineOf = vi.fn(async () => null);
    await say("open tkt ZZZ999");
    api.readPnr = vi.fn(async () => ({ pnr: "AGXLQO", airline: "UNITED", surnames: [], flights: [] }));
    await say("open tkt", { quoted: { messageId: "pic", text: "" }, quotedMedia: async () => ({ buffer: Buffer.from("jpg"), mimeType: "image/jpeg" }) });
    expect(sent).toEqual([]);
  });

  it("ValueJet named but no PNR: asks for it", async () => {
    const { sent, say } = setup([]);
    await say("open tkt valuejet");
    expect(sent).toEqual([{ chatId: GROUP, text: 'Please send the PNR, e.g. "open tkt ABC123", or reply "open tkt" to the ticket.' }]);
  });

  it("a failure goes to the control room only", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.openTicket = vi.fn(async () => {
      throw new Error("SJZYUR has no issued e-ticket (no TKT/ET line) — nothing was changed");
    });
    await say("open tkt SJZYUR");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
    expect(sent.find((s) => s.chatId === ROOM && s.text.startsWith("❌"))!.text).toContain("no issued e-ticket");
  });
});

describe("R: reschedule (United, Enugu Air, XeJet, Rano)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const ticket = { messageId: "t1", text: "United Nigeria ticket\nPNR: AGXPDV\nUN0595 ABV-LOS 15 Dec 19:30" };

  it("with an amount to pay: the payment page goes to the group with 'Kindly advise issuance'", async () => {
    const { sent, say, roomSay, api } = setup([]);
    await say("R JOS-ABV 20th Dec 12:20pm", { quoted: ticket });
    expect(sent[0]).toEqual({ chatId: GROUP, text: "Copy" });
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("🔁 United rescheduling — Don's group\nChange to: JOS-ABV, 20 Dec 2026, 12:20\n");
    expect(api.logins).toHaveBeenCalledWith("UNITED");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(api.reschedule).toHaveBeenCalledWith({ userId: "u-florence", airline: "UNITED", pnr: "AGXPDV", text: "R JOS-ABV 20th Dec 12:20pm", confirmFree: false });
    expect(sent.find((s) => s.image)).toEqual({ chatId: GROUP, text: "Amount payable: ₦984,000\nKindly advise issuance", image: true });
  });

  it("nothing to pay: the control room is asked Y/N; Y changes it and the group gets the itinerary", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.reschedule = vi.fn(async (input: { confirmFree?: boolean }) =>
      input.confirmFree
        ? { status: "done" as const, amount: 0, screenshot: Buffer.from("png") }
        : { status: "free" as const, oldFlight: "UN0595 ABV - LOS Tue, 15 Dec 2026 19:30", newFlight: "ABV - LOS 2026-12-20 19:30 (Economy Saver)" }
    ) as never;
    await say("R 20 Dec", { quoted: ticket });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    const ask = sent.find((s) => s.chatId === ROOM && s.text.startsWith("*Free change*"))!.text;
    expect(ask).toBe(
      "*Free change* — United, Don's group\nABV-LOS, 20 December, 19:30\n\nKindly confirm:\n*Y* to proceed\n*N* to cancel"
    );
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
    await roomSay("Y");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === ROOM).pop()!.text).toBe("On it");
    expect(api.reschedule).toHaveBeenLastCalledWith(expect.objectContaining({ pnr: "AGXPDV", confirmFree: true }));
    expect(sent.find((s) => s.image)).toEqual({ chatId: GROUP, text: "Ticket rescheduled as requested", image: true });
  });

  it("no seat left in the ticket's cabin: the group is told, nothing else happens", async () => {
    for (const [cabin, seats, text] of [
      ["ECONOMY", 1, "No economy seat available on ABV-LOS, 24 December, 12:05.\n\nKindly advise another date or time."],
      ["BUSINESS", 2, "No business class seat available on ABV-LOS, 24 December, 12:05 for 2 passengers.\n\nKindly advise another date or time."],
    ] as const) {
      const { sent, say, roomSay, api } = setup([]);
      api.reschedule = vi.fn(async () => ({ status: "noseat" as const, cabin, seats, flight: "ABV - LOS 2026-12-24 12:05" })) as never;
      await say("R 24 Dec 12pm", { quoted: ticket });
      await roomSay("1");
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.filter((x) => x.chatId === GROUP).map((x) => x.text)).toEqual(["Copy", text]);
      expect(sent.some((x) => x.image)).toBe(false);
      expect(api.reschedule).toHaveBeenCalledTimes(1);
    }
  });

  it("free change, N: 'Aborted' in the control room, nothing to the group", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.reschedule = vi.fn(async () => ({ status: "free" as const, oldFlight: "UN0595 ABV - LOS", newFlight: "ABV - LOS 2026-12-20" })) as never;
    await say("R 20 Dec", { quoted: ticket });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    await roomSay("N");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === ROOM).pop()!.text).toBe("Aborted");
    expect(api.reschedule).toHaveBeenCalledTimes(1);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
  });

  it("a ticket picture with a caption: the PNR comes from the picture", async () => {
    const { sent, say, api } = setup([]);
    api.readPnr = vi.fn(async () => ({ pnr: "ENU7QK", airline: "ENUGU", surnames: ["MARSHALL"], flights: [{ from: "ENU", to: "ABV", date: "2026-12-14", time: "09:05" }] }));
    await say("R Enu Abv on Wednesday", {
      quoted: { messageId: "pic", text: "140,000\nKindly confirm the itinerary before advising issuance" },
      quotedMedia: async () => ({ buffer: Buffer.from("jpg"), mimeType: "image/jpeg" }),
    });
    expect(sent[0]).toEqual({ chatId: GROUP, text: "Copy" });
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("🔁 Enugu Air rescheduling — Don's group\nChange to: 20 Dec 2026\n");
  });

  it("no time given: the group picks from that day's flights, then it continues with the same login", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.reschedule = vi.fn(async (input: { time?: string }) =>
      input.time
        ? { status: "quote" as const, amount: 50000, screenshot: Buffer.from("png") }
        : { status: "choose" as const, times: ["09:00", "16:25", "17:45"], date: "2026-12-16", route: "ENU-ABV" }
    ) as never;
    await say("R Enu Abv on Wednesday", { quoted: ticket });
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("Change to: 20 Dec 2026\n");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).pop()!.text).toBe("Available flights, ENU-ABV, 16 Dec 2026:\n1. 09:00\n2. 16:25\n3. 17:45\n\nReply with the number or the time.");
    await say("2");
    await vi.advanceTimersByTimeAsync(10);
    expect(api.reschedule).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "u-florence", pnr: "AGXPDV", time: "16:25" }));
    expect(sent.find((s) => s.image)).toEqual({ chatId: GROUP, text: "Amount payable: ₦50,000\nKindly advise issuance", image: true });
  });

  it("already checked in: the group is asked to offload the ticket, nothing in the control room (Aero 1986CG)", async () => {
    const { sent, say, roomSay, api } = setup([]);
    const fail = (m: string) => { api.reschedule = vi.fn(async () => { throw new Error(m); }) as never; };
    fail("Aero Contractors didn't open Change Flight for 1986CG: PNR has coupon A or C status, offload or board it first");
    await say("R Enu Abv on Wednesday", { quoted: ticket });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((x) => x.chatId === GROUP).pop()!.text).toBe("Kindly offload ticket boss, as the pax has already checked in");
    expect(sent.some((x) => x.text.includes("failed"))).toBe(false);
    // Any other failure is still the control room's.
    fail("Aero Contractors didn't open Change Flight for 1986CG.");
    await say("R Enu Abv on Thursday", { quoted: ticket });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.pop()).toMatchObject({ chatId: ROOM, text: expect.stringContaining("failed") });
  });

  it("a split keeps each infant with an adult and never gives an infant a seat", () => {
    const p = [
      { name: "A1" }, { name: "A2" }, { name: "C1", type: "CHILD" as const }, { name: "I1", type: "INFANT" as const }, { name: "I2", type: "INFANT" as const },
    ];
    const { group, left } = takeSeats(p, 1);
    expect(group.map((x) => x.name)).toEqual(["A1", "I1"]);
    expect(left.map((x) => x.name)).toEqual(["A2", "C1", "I2"]);
  });

  it("Copy goes out before the ticket picture is read", async () => {
    const { sent, say, api } = setup([]);
    let finish!: () => void;
    api.readPnr = vi.fn(() => new Promise((r) => { finish = () => r({ pnr: "AB4M57", airline: "ENUGU", surnames: [], flights: [{ from: "ABV", to: "QRW", date: "2026-12-20", time: "07:00" }, { from: "QRW", to: "ABV", date: "2026-12-22", time: "09:00" }] }); })) as never;
    const done = say("R Abv-Qrw 18th December 11am", { quoted: { messageId: "pic", text: "" }, quotedMedia: async () => ({ buffer: Buffer.from("jpg"), mimeType: "image/jpeg" }) });
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
    finish();
    await done;
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
  });

  it("ValueJet: left to the staff; R without a reply: not a reschedule", async () => {
    const { sent, say } = setup([]);
    await say("R 20 Dec", { quoted: { messageId: "v", text: "ValueJet VK321 PNR SJZYUR" } });
    expect(sent).toEqual([]);
  });

  it("no tick box (no-show / flown): control room gets the mail details, the group 'Sending mail'", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.reschedule = vi.fn(async () => ({
      status: "mail" as const,
      lastName: null,
      flights: ["UN0595 ABV - LOS Tue, 15 Dec 2026 19:30"],
      route: "ABV-LOS",
      time: "19:30",
    })) as never;
    // "R for tomorrow, same route, same time" on a ticket picture: surname, route and time come from the ticket.
    api.readPnr = vi.fn(async () => ({ pnr: "AGXPDV", airline: "UNITED", surnames: ["ABDULWAHAB", "IBRAHIM"], flights: [{ from: "ABV", to: "LOS", date: "2026-12-15", time: "19:30" }] }));
    await say("R for tomorrow, same route, same time", { quoted: { messageId: "pic", text: "" }, quotedMedia: async () => ({ buffer: Buffer.from("jpg"), mimeType: "image/jpeg" }) });
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("🔁 United rescheduling — Don's group\nChange to: 20 Dec 2026, 19:30\n");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    const room = sent.filter((s) => s.chatId === ROOM).map((s) => s.text);
    expect(room).toContain("📧 *Kindly send mail to reschedule* — United, Don's group");
    expect(room).toContain("Kindly reschedule tickets,\n\nAGXPDV\nABDULWAHAB\nIBRAHIM\n\nABV-LOS\n20 Dec 2026\n19:30\n\nBest regards");
    expect(room[room.length - 1]).toBe("travelagencydesk@flyunitednigeria.com, Nnonyelum.ibemere@flyunitednigeria.com, contactus@tdislogistics.com");
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy", "Sending mail"]);
  });

  it("a failure goes to the control room only", async () => {
    const { sent, say, roomSay, api } = setup([]);
    api.reschedule = vi.fn(async () => {
      throw new Error("No flight on 2026-12-20 for that route.");
    });
    await say("R 20 Dec", { quoted: ticket });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["Copy"]);
    expect(sent.find((s) => s.chatId === ROOM && s.text.startsWith("❌"))!.text).toContain("No flight on 2026-12-20");
  });
});

describe("booking desk: prices, sold-out class, instant payment, short hold (TDIS 2026-12-15)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("lists the other times with their prices", async () => {
    const { sent, say } = setup([
      {
        status: "choose",
        request: details,
        askedTime: "07:00 AM",
        flights: [
          { departureTime: "10:30", label: "10:30 AM", price: "₦95,000", offer: null },
          { departureTime: "14:15", label: "2:15 PM", price: null, offer: { cabin: "PREMIUM", name: "Premium", price: "₦140,000" } },
        ],
      },
    ]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 08031234567 john@example.com");
    const list = sent.find((s) => s.chatId === GROUP && /No seats left/.test(s.text))!;
    expect(list.text).toContain("1. 10:30 AM – ₦95,000");
    expect(list.text).toContain("2. 2:15 PM – no economy, Premium ₦140,000");
  });

  it("economy sold out: 1 books premium", async () => {
    const { sent, say, roomSay, api } = setup([
      { status: "ready", request: details, flight: { departureTime: "19:10", label: "7:10 PM", price: null, offer: { cabin: "PREMIUM", name: "Premium", price: "₦140,000" } } },
    ]);
    await say("B United ABV LOS 2 Jan 7:10pm Mr John Okafor 08031234567 john@example.com");
    expect(sent.at(-1)).toEqual({ chatId: GROUP, text: "No economy seats on the 7:10 PM flight.\n1. Book Premium at ₦140,000\n2. Disregard" });
    expect(sent.some((s) => s.chatId === ROOM)).toBe(false);
    expect(await say("thanks")).toBe(false);
    expect(await say("1")).toBe(true);
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("Premium");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ cabin: "PREMIUM" }) }));
  });

  it("2 disregards silently; no answer in 5 minutes drops it", async () => {
    const offerFlight = { departureTime: "19:10", label: "7:10 PM", price: null, offer: { cabin: "BUSINESS" as const, name: "Business class", price: "₦210,000" } };
    const a = setup([{ status: "ready", request: details, flight: offerFlight }]);
    await a.say("B United ABV LOS 2 Jan 7:10pm Mr John Okafor 08031234567 john@example.com");
    const before = a.sent.length;
    expect(await a.say("2")).toBe(true);
    expect(a.sent.length).toBe(before);
    expect(a.sent.some((s) => s.chatId === ROOM)).toBe(false);

    const b = setup([{ status: "ready", request: details, flight: offerFlight }]);
    await b.say("B United ABV LOS 2 Jan 7:10pm Mr John Okafor 08031234567 john@example.com");
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    expect(await b.say("1")).toBe(false);
    expect(b.sent.some((s) => s.chatId === ROOM)).toBe(false);
  });

  it("round trip, return sold out: 1 books only the outbound", async () => {
    const trip = { ...details, returnDate: "2099-01-05", returnTime: "18:00" };
    const { sent, say, roomSay, api } = setup([
      {
        status: "ready",
        request: trip,
        flight: { departureTime: "19:10", label: "7:10 PM", price: "₦95,000" },
        returnFlight: { departureTime: "18:00", label: "6:00 PM", price: null, offer: null },
      },
    ]);
    await say("B United ABV LOS 2 Jan 7:10pm return 5 Jan 6pm Mr John Okafor 08031234567 john@example.com");
    const ask = sent.at(-1)!;
    expect(ask.chatId).toBe(GROUP);
    expect(ask.text).toBe("The return LOS → ABV on Mon 5 Jan is sold out in economy.\n1. Book only the outbound: ABV → LOS, Fri 2 Jan, 7:10 PM\n2. Disregard");
    await say("1");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: "19:10", returnTime: undefined, request: expect.objectContaining({ returnDate: null }) }));
  });

  it("round trip, outbound sold out: 1 books only the return, as a one-way", async () => {
    const trip = { ...details, returnDate: "2099-01-05", returnTime: "18:00" };
    const { sent, say, roomSay, api } = setup([
      {
        status: "ready",
        request: trip,
        flight: { departureTime: "19:10", label: "7:10 PM", price: null, offer: null },
        returnFlight: { departureTime: "18:00", label: "6:00 PM", price: "₦99,000" },
      },
    ]);
    await say("B United ABV LOS 2 Jan 7:10pm return 5 Jan 6pm Mr John Okafor 08031234567 john@example.com");
    expect(sent.at(-1)!.text).toBe("The outbound ABV → LOS on Fri 2 Jan is sold out in economy.\n1. Book only the return: LOS → ABV, Mon 5 Jan, 6:00 PM\n2. Disregard");
    await say("1");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(
      expect.objectContaining({ departureTime: "18:00", request: expect.objectContaining({ origin: "LOS", destination: "ABV", date: "2099-01-05", returnDate: null }) })
    );
  });

  it("instant payment only: the group is told, the control room books it by hand", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM", price: "₦150,000" } }]);
    (api.job as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "FAILED",
      error: { message: "Booking failed", detail: "INSTANT_PAYMENT_ONLY: the airline offers no book-on-hold for this flight" },
    });
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 08031234567 john@example.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.filter((s) => s.chatId === GROUP).at(-1)!.text).toBe("Only instant payment is available for this flight.");
    const room = sent.filter((s) => s.chatId === ROOM).at(-1)!.text;
    expect(room).toContain("United booking request — Don's group");
    expect(room).toContain("Login: Florence");
    expect(room).toContain("Only instant payment available, kindly book manually.");
  });

  describe("instant payment with the amount (TDIS, 2026-12-28)", () => {
    const instant = { status: "FAILED", error: { message: "Booking failed", detail: "INSTANT_PAYMENT_ONLY: only immediate payment (NoPaymentRequered, Invoice). [total=160000]" } };
    const bought = { status: "SUCCESS", result: { pnr: "PAID12", totalPayable: 160000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } };
    async function asked(store: PayStore | null = null) {
      const s = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM", price: "₦160,000" } }], store);
      const job = s.api.job as ReturnType<typeof vi.fn>;
      const book = s.api.book as ReturnType<typeof vi.fn>;
      s.api.paid = vi.fn(async () => {});
      job.mockResolvedValue(instant);
      await s.say("B United ABV LOS 2 Jan 7am Mr John Okafor 08031234567 john@example.com", { messageId: "b-pay" });
      await s.roomSay("1");
      await vi.advanceTimersByTimeAsync(6000);
      const room = () => s.sent.filter((m) => m.chatId === ROOM).at(-1)!.text;
      const group = () => s.sent.filter((m) => m.chatId === GROUP);
      const code = () => /replying \*(\d{4})\*/.exec(room())![1]!;
      return { ...s, job, book, room, group, code };
    }

    it("the group sees the amount; only Y and the number in the control room buy it", async () => {
      const s = await asked();
      expect(s.group().at(-1)!.text).toBe("Only instant payment is available for this ticket.\nAmount: ₦160,000");
      expect(s.room()).toContain("*Total: ₦160,000*\n\nReply *Y* to buy it now or *N* to cancel.");
      expect(s.book).toHaveBeenCalledTimes(1);
      expect(s.book.mock.calls[0]![0].payNow).toBeUndefined();
      await s.say("Y");
      await s.say("yes");
      expect(s.book).toHaveBeenCalledTimes(1);

      await s.roomSay("Y");
      expect(s.book).toHaveBeenCalledTimes(1); // Y alone buys nothing
      const code = s.code();
      await s.say(code); // the number in the group: nothing
      await s.roomSay(code === "9999" ? "9998" : "9999");
      expect(s.room()).toBe("That number doesn't match. Nothing was bought.");
      expect(s.book).toHaveBeenCalledTimes(1);

      s.job.mockResolvedValue(bought);
      await s.roomSay(code);
      await s.roomSay(code); // twice: bought once
      await vi.advanceTimersByTimeAsync(6000);
      expect(s.book).toHaveBeenCalledTimes(2);
      expect(s.book.mock.calls[1]![0].payNow).toEqual({ total: 160000 });
      const last = s.group().at(-1)!;
      expect(last).toMatchObject({ image: true, text: "" }); // the ticket alone, no caption
      expect(s.room()).toContain("✅ Ticket bought for Don's group: PAID12, ₦160,000");
      expect(s.api.paid).toHaveBeenCalledWith("job1");
    });

    it("N, a late number, and a cancel from the group buy nothing", async () => {
      const a = await asked();
      await a.roomSay("N");
      expect(a.room()).toContain("cancelled. Nothing was bought.");
      expect(await a.roomSay("Y")).toBe(false);

      const b = await asked();
      await b.roomSay("Y");
      const code = b.code();
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
      await b.roomSay(code);
      expect(b.book).toHaveBeenCalledTimes(1);

      const c = await asked();
      await c.say("C", { quoted: { messageId: "b-pay", text: "B United ABV LOS" } });
      expect(c.room()).toContain("was cancelled by the group. Nothing was bought.");
      await c.roomSay("Y");
      expect(c.book).toHaveBeenCalledTimes(1);
    });

    it("another price: asked again, never paid at the new one", async () => {
      const s = await asked();
      await s.roomSay("Y");
      s.job.mockResolvedValue({ status: "FAILED", error: { detail: "PAY_PRICE_CHANGED: 160000 was approved, the airline now asks 175000. [total=175000]" } });
      await s.roomSay(s.code());
      await vi.advanceTimersByTimeAsync(6000);
      expect(s.room()).toContain("changed from ₦160,000 before paying, so nothing was bought.\n*Total: ₦175,000*");
      expect(s.book).toHaveBeenCalledTimes(2);
    });

    it("says whether nothing was bought, or that nobody can tell; never tries again", async () => {
      for (const [detail, text] of [
        ["PAY_NOT_DONE: SEAT_GONE", "❌ Nothing was bought."],
        ["PAY_UNCLEAR: no booking reference was shown", "I can't tell whether this ticket was bought.* Please check Florence's portal BEFORE paying by hand."],
        ["connection lost", "I can't tell whether this ticket was bought."],
      ]) {
        const s = await asked();
        await s.roomSay("Y");
        s.job.mockResolvedValue({ status: "FAILED", error: { detail } });
        await s.roomSay(s.code());
        await vi.advanceTimersByTimeAsync(6000);
        expect(s.room()).toContain(text);
        await s.roomSay("reset");
        await vi.advanceTimersByTimeAsync(6000);
        expect(s.book).toHaveBeenCalledTimes(2);
      }
    });

    describe("a restart while a payment waits (TDIS, 2027-01-01)", () => {
      const AUTH = mkdtempSync(join(tmpdir(), "pay-"));
      const files = (n: number) => filePayStore(join(AUTH, `${n}.json`));
      /** The bot after a restart: a new desk on the same saved file. */
      const restarted = (store: PayStore) => {
        const s = setup([], store);
        s.api.paid = vi.fn(async () => {});
        (s.api.job as ReturnType<typeof vi.fn>).mockResolvedValue(bought);
        return { ...s, book: s.api.book as ReturnType<typeof vi.fn>, room: () => s.sent.filter((m) => m.chatId === ROOM).at(-1)?.text ?? "" };
      };

      it("before the Y: Y and the number still buy it, once, the same booking", async () => {
        const before = await asked(files(1));
        const s = restarted(files(1));
        expect(s.desk.questionsWaiting()).toBe(1);
        await s.roomSay("Y");
        expect(s.book).not.toHaveBeenCalled();
        await s.roomSay(/replying \*(\d{4})\*/.exec(s.room())![1]!);
        await vi.advanceTimersByTimeAsync(6000);
        expect(s.book).toHaveBeenCalledTimes(1);
        expect(s.book.mock.calls[0]![0]).toEqual({ ...before.book.mock.calls[0]![0], payNow: { total: 160000 } });
        expect(s.sent.filter((m) => m.chatId === GROUP).at(-1)).toMatchObject({ image: true, text: "" });
      });

      it("after the Y: the number already given works; once used, a restart never buys again", async () => {
        const before = await asked(files(2));
        await before.roomSay("Y");
        const code = before.code();
        const s = restarted(files(2));
        await s.roomSay(code);
        const again = restarted(files(2)); // while it is being bought
        await again.roomSay(code);
        await again.roomSay("Y");
        await vi.advanceTimersByTimeAsync(6000);
        expect(s.book).toHaveBeenCalledTimes(1);
        expect(again.book).not.toHaveBeenCalled();
      });

      it("the time it had isn't started again, and N or the group's C is kept", async () => {
        const a = await asked(files(3));
        await a.roomSay("Y");
        await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
        const late = restarted(files(3));
        await late.roomSay(a.code());
        expect(late.book).not.toHaveBeenCalled();

        const b = await asked(files(4));
        await b.roomSay("N");
        expect(restarted(files(4)).desk.questionsWaiting()).toBe(0);

        await asked(files(5));
        const c = restarted(files(5));
        await c.say("C", { quoted: { messageId: "b-pay", text: "B United ABV LOS" } });
        expect(c.room()).toContain("was cancelled by the group. Nothing was bought.");
        expect(restarted(files(5)).desk.questionsWaiting()).toBe(0);
      });

      it("an approval that can't be recorded buys nothing; a damaged file stops nothing", async () => {
        let full = false;
        const inner = files(6);
        const s = await asked({ load: () => inner.load(), save: (a) => { if (full) throw new Error("disk full"); inner.save(a); } });
        await s.roomSay("Y");
        const code = s.code();
        full = true;
        await s.roomSay(code);
        expect(s.room()).toContain("so nothing was bought");
        expect(s.book).toHaveBeenCalledTimes(1);

        writeFileSync(join(AUTH, "7.json"), "{half");
        expect(restarted(files(7)).desk.questionsWaiting()).toBe(0);
      });
    });

    it("a low balance stops it", async () => {
      const s = await asked();
      await s.roomSay("Y");
      s.book.mockResolvedValue({ jobId: "", status: "FAILED", error: "low", refused: true, lowBalance: 50000 });
      await s.roomSay(s.code());
      await vi.advanceTimersByTimeAsync(10);
      expect(s.room()).toContain("Nothing was bought: the last United balance read is ₦50,000, less than ₦160,000.");
    });
  });

  it("time limit very close: the limit is under the screenshot, then only the PNR", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: { ...details, airline: "VALUEJET" }, flight: { departureTime: "13:45", label: "1:45 PM", price: "₦98,000" } }]);
    (api.job as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "SUCCESS",
      result: { pnr: "MIIBMR", totalPayable: 98000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", timeLimit: "Mon 5 Jan, 1:40 PM" },
    });
    await say("B ValueJet ABV LOS today 1:45pm Mr John Okafor 08031234567 john@example.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(6000);
    const done = sent.find((s) => s.image)!;
    expect(done.chatId).toBe(GROUP);
    expect(done.text).toBe("98,000\n*Kindly confirm the itinerary before advising issuance*\n*Ticket time limit: Mon 5 Jan, 1:40 PM*\n*Note: ValueJet seat may still be taken if not issued in time. We will reconfirm ticket validity once you give a go-ahead.*");
    const after = sent.slice(sent.indexOf(done) + 1).filter((s) => s.chatId === GROUP).map((s) => s.text);
    expect(after).toEqual(["MIIBMR"]);
    expect(sent.filter((s) => s.chatId === ROOM).some((s) => /10 minutes/.test(s.text))).toBe(false);
  });
});

describe("replying with only what changed (TDIS, 2026-12-15)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } };
  const earlier = { messageId: "b1", text: "B United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567" };
  const readCalls = (api: DeskApi) => (api.read as ReturnType<typeof vi.fn>).mock.calls;

  it("B + changes replying to an earlier B: the earlier request, the changes on top", async () => {
    const { say, api, sent } = setup([ready]);
    expect(await say("B 20 Dec 4pm", { quoted: earlier })).toBe(true);
    expect(readCalls(api)[0][0]).toBe("United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567");
    expect(readCalls(api)[0][3]).toBe("20 Dec 4pm");
    expect(sent[0].text).toBe("Copy");
  });

  it("no B needed when replying to a B request; chatter is left alone", async () => {
    const { say, api } = setup([ready]);
    expect(await say("thanks", { quoted: earlier })).toBe(false);
    expect(await say("ok noted", { quoted: earlier })).toBe(false);
    expect(await say("Lagos to Abuja 21 Dec", { quoted: earlier })).toBe(true);
    expect(readCalls(api)[0][3]).toBe("Lagos to Abuja 21 Dec");
  });

  it("a reply to the reply keeps the first request and both changes, latest last", async () => {
    const { say, api } = setup([ready, ready]);
    await say("B 20 Dec", { quoted: earlier, messageId: "r1" });
    await say("4pm", { quoted: { messageId: "r1", text: "B 20 Dec" } });
    expect(readCalls(api)[1][0]).toBe("United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567");
    expect(readCalls(api)[1][3]).toBe("20 Dec\n---\n4pm");
  });

  it("B + new trip replying to a ticket or ID picture: the names on it", async () => {
    const { say, api } = setup([ready]);
    api.readNames = vi.fn(async () => ["Mr John Chukwuemeka OKAFOR"]);
    const picture = { messageId: "p1", text: "" };
    expect(await say("B United Abuja to Lagos 20 Dec 7am", { quoted: picture, quotedMedia: async () => ({ buffer: Buffer.from("x"), mimeType: "image/jpeg" }) })).toBe(true);
    expect(readCalls(api)[0][0]).toBe("Mr John Chukwuemeka OKAFOR");
    expect(readCalls(api)[0][3]).toBe("United Abuja to Lagos 20 Dec 7am");
  });

  it("a bare B still books the message it replies to as written", async () => {
    const { say, api } = setup([ready]);
    await say("B", { quoted: earlier });
    expect(readCalls(api)[0][0]).toBe("United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567");
    expect(readCalls(api)[0].length).toBe(3);
  });

  it("R correction replying to an earlier R: same ticket, the whole change written out", async () => {
    const { sent, say, roomSay, api } = setup([]);
    const ticket = { messageId: "t1", text: "United Nigeria ticket\nPNR: AGXPDV\nUN0595 ABV-LOS 15 Dec 19:30" };
    await say("R JOS-ABV 20th Dec 12:20pm", { quoted: ticket, messageId: "r-1" });
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    api.readReschedule = vi.fn(async (_t: string, before?: unknown) => ({ ...(before as object), date: "2026-12-22" }) as never);
    sent.length = 0;
    expect(await say("22 Dec", { quoted: { messageId: "r-1", text: "R JOS-ABV 20th Dec 12:20pm" } })).toBe(true);
    expect((api.readReschedule as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ origin: "JOS", destination: "ABV", time: "12:20" });
    expect(sent[0].text).toBe("Copy");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(10);
    expect(api.reschedule).toHaveBeenLastCalledWith(expect.objectContaining({ pnr: "AGXPDV", text: "R JOS-ABV 22 Dec 2026 12:20" }));
    expect(await say("thank you", { quoted: { messageId: "r-1", text: "R JOS-ABV 20th Dec 12:20pm" } })).toBe(false);
  });
});

describe("sold out (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the asked flight sold out: said so, then the available ones with prices", async () => {
    const { sent, say } = setup([
      {
        status: "choose",
        request: details,
        askedTime: "07:00 AM",
        soldOut: "07:00 AM",
        flights: [{ departureTime: "11:10", label: "11:10 AM", price: "₦95,000" }],
      } as ReadResult,
    ]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 08031234567 john@example.com");
    expect(sent[1].text).toBe("The 07:00 AM United flight is sold out. Available:\n\n1. 11:10 AM – ₦95,000\n\nReply with the number or the time.");
  });

  it("every flight sold out", async () => {
    const { sent, say } = setup([{ status: "none", request: details, soldOut: true } as ReadResult]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 08031234567 john@example.com");
    expect(sent[1].text).toBe("All United flights ABV → LOS on Fri 2 Jan are sold out.");
  });
});

describe("only one login (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("books straight away: nothing asked in the control room", async () => {
    const { sent, say, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM" } }]);
    api.logins = vi.fn(async () => [{ userId: "u-mohammed", name: "Mohammed" }]);
    await say("B United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-mohammed" }));
    expect(sent.filter((s) => s.chatId === ROOM)).toEqual([]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.find((s) => s.image)!.chatId).toBe(GROUP);
  });
});

import { LoginPool, memoryPoolStore, parseStaffList, normalizeNumber } from "./loginPool";

describe("login pool: sign out frees logins (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const POOLGROUP = "innovation@g.us";
  const AKIB = "2348031111111@s.whatsapp.net";

  function poolSetup(readResults: ReadResult[]) {
    const s = setup(readResults);
    const pool = new LoginPool(memoryPoolStore({ group: POOLGROUP, staff: { "2348031111111": "Florence" } }), () => "2348140962303");
    const desk = new BookingDesk(
      s.api,
      {
        sendText: async (chatId, text) => void s.sent.push({ chatId, text }),
        sendImage: async (chatId, _b, caption) => void s.sent.push({ chatId, text: caption ?? "", image: true }),
        groupName: async () => "Don's group",
      },
      { get: () => ROOM, set: () => false },
      pool
    );
    const say = (text: string, over: Partial<DeskMessage> = {}) =>
      desk.handle({ chatId: GROUP, isGroup: true, senderId: "don@lid", senderIds: ["don@lid"], messageId: `m${Math.random()}`, text, quoted: null, ...over });
    const staffSays = (text: string, ids = [AKIB]) => say(text, { chatId: POOLGROUP, senderId: ids[0], senderIds: [POOLGROUP, ...ids] });
    return { ...s, pool, say, staffSays };
  }
  const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM" } };

  const B = "B United ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com";

  it('"bot intro" and "bot how" send the guides, in the login group only (TDIS, 2026-12-19)', async () => {
    const { sent, say, staffSays } = poolSetup([]);
    expect(await staffSays("Bot intro", ["x@lid"])).toBe(true);
    expect(sent.at(-1)).toMatchObject({ chatId: POOLGROUP, text: expect.stringContaining("*TDIS BOT UPDATE: LOGINS*") });
    expect(await staffSays("bot how?", ["x@lid"])).toBe(true);
    expect(sent.at(-1)).toMatchObject({ chatId: POOLGROUP, text: expect.stringContaining("*TDIS BOT COMMANDS*") });
    expect(sent.at(-1)!.text).toContain("X = GET THE NAME AND PNR");
    expect(sent.at(-1)!.text).toContain("DRAFT = AIRLINE EMAIL");
    expect(sent.length).toBe(2);
    expect(await say("bot how")).toBe(false); // a customer group
    expect(await staffSays("bot how do I book", ["x@lid"])).toBe(false);
    expect(sent.length).toBe(2);
  });

  it('"bot how" works in TDIS TICKETERS too, "bot intro" does not (TDIS, 2026-12-27)', async () => {
    const { sent, say } = poolSetup([]);
    expect(await say("Bot how", { chatId: TICKETERS_GROUP })).toBe(true);
    expect(sent).toEqual([{ chatId: TICKETERS_GROUP, text: expect.stringContaining("*TDIS BOT COMMANDS*") }]);
    expect(await say("bot intro", { chatId: TICKETERS_GROUP })).toBe(false);
    expect(sent.length).toBe(1);
  });

  it("an unknown number signs out: the control room is asked who, and the number picked books", async () => {
    const { sent, say, staffSays, api } = poolSetup([ready, ready]);
    await say(B);
    expect(sent.at(-1)!.text).toMatch(/Which login|1\. Florence/);
    expect(await staffSays("Signing out", ["2348099999999@s.whatsapp.net"])).toBe(true);
    const ask = sent.at(-1)!;
    expect(ask.chatId).toBe(ROOM);
    expect(ask.text).toContain("Who was it?");
    expect(ask.text).toContain("2. Mohammed");
    await say("2", { chatId: ROOM });
    expect(sent.some((s) => s.chatId === ROOM && /Mohammed's logins are used for bookings until/.test(s.text))).toBe(true);
    // The request already waiting goes ahead on it, and so does the next one.
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-mohammed" }));
    await vi.advanceTimersByTimeAsync(6000);
    (api.book as ReturnType<typeof vi.fn>).mockClear();
    await say(B, { chatId: "other@g.us" });
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-mohammed" }));
  });

  it("a number on the staff list signs out: their logins are used without asking", async () => {
    const { sent, say, staffSays, api } = poolSetup([ready]);
    await staffSays("sign out");
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("Florence's logins are used for bookings until");
    await say(B);
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-florence" }));
  });

  it("two people sign out together: each is asked for, and both are saved as off shift (TDIS, 2026-12-23)", async () => {
    const run = async (answers: string[]) => {
      const { sent, say, staffSays, api } = poolSetup([]);
      const off = vi.fn(async (_: { userId: string; until: number | null }) => {});
      api.offShift = off;
      await staffSays("sign out", ["2348099999999@s.whatsapp.net"]);
      await staffSays("sign out", ["2348088888888@s.whatsapp.net"]);
      expect(sent.at(-1)!.text).toContain("Another person signed out (2 so far)");
      for (const text of answers) await say(text, { chatId: ROOM });
      expect(off.mock.calls.map(([o]) => o.userId)).toEqual(["u-florence", "u-mohammed"]);
      expect(off.mock.calls.every(([o]) => o.until! > Date.now())).toBe(true);
      return sent;
    };
    await run(["1 and 2"]);
    expect((await run(["1", "2"])).some((m) => /who was the other person/.test(m.text))).toBe(true);
  });

  it("two people signed out: the first is used first, the second while it's busy, a third booking asks (TDIS, 2026-12-24)", async () => {
    for (const answers of [["2", "1"], ["2 1"]]) {
      const { sent, say, staffSays, api } = poolSetup([ready, ready, ready]);
      api.job = vi.fn(async () => ({ status: "RUNNING" }) as never);
      const two = await api.logins("UNITED");
      api.logins = vi.fn(async () => [...two, { userId: "u-ayo", name: "Zainab" }]);
      await staffSays("sign out", ["2348099999999@s.whatsapp.net"]);
      await staffSays("sign out", ["2348088888888@s.whatsapp.net"]);
      for (const text of answers) await say(text, { chatId: ROOM });
      expect(sent.at(-1)!.text).toMatch(/Florence's logins are the second choice until .*used when Mohammed's login is on another booking/);
      for (const chatId of ["a@g.us", "b@g.us"]) await say(B, { chatId });
      expect((api.book as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].userId)).toEqual(["u-mohammed", "u-florence"]);
      await say(B, { chatId: "c@g.us" });
      expect(sent.at(-1)!).toMatchObject({ chatId: ROOM, text: expect.stringMatching(/Pick a second account[\s\S]*1\. Zainab/) });
      expect(api.book).toHaveBeenCalledTimes(2);
    }
  });

  it("one sign-out seen, two numbers sent: the second is the second choice", async () => {
    const { sent, say, staffSays } = poolSetup([]);
    await staffSays("sign out", ["2348099999999@s.whatsapp.net"]);
    await say("1", { chatId: ROOM });
    expect(sent.at(-1)!.text).toContain("Did another person sign out too?");
    expect(await say("1", { chatId: ROOM })).toBe(false); // the same person again
    await say("2", { chatId: ROOM });
    expect(sent.at(-1)!.text).toContain("Mohammed's logins are the second choice");
    expect(await say("1", { chatId: ROOM })).toBe(false); // asked no more
  });

  it("Overland is among the logins; with one saved, it says whose is used", async () => {
    const { sent, say, staffSays, api } = poolSetup([]);
    const all = await api.logins("UNITED");
    api.logins = vi.fn(async (key: string) => (key === "OVERLAND" ? all.slice(1, 2) : all));
    await staffSays("sign out", ["2348099999999@s.whatsapp.net"]);
    await say("2", { chatId: ROOM });
    expect(sent.at(-1)!.text).toContain("Arik Air, Overland.");
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    await staffSays("sign out", ["2348099999999@s.whatsapp.net"]);
    await say("1", { chatId: ROOM });
    expect(sent.at(-1)!.text).toContain("Overland uses Mohammed's login, the only one saved.");
  });

  it("someone on the staff list signs in again: no longer off shift", async () => {
    const { staffSays, api, sent } = poolSetup([]);
    const off = vi.fn(async (_: { userId: string; until: number | null }) => {});
    api.offShift = off;
    await staffSays("sign in");
    expect(off).toHaveBeenCalledWith({ userId: "u-florence", until: null });
    expect(sent).toEqual([]);
  });

  it("signing in says nothing and changes nothing", async () => {
    const { sent, staffSays } = poolSetup([]);
    expect(await staffSays("Sign in", ["2348099999999@s.whatsapp.net"])).toBe(true);
    expect(sent).toEqual([]);
  });

  it("staff list and numbers", () => {
    expect(parseStaffList("staff\n08031234567 Akib\n+234 812 345 6789 Musa")).toEqual([
      { number: "2348031234567", name: "Akib" },
      { number: "2348123456789", name: "Musa" },
    ]);
    expect(parseStaffList("thanks")).toBeNull();
    expect(normalizeNumber("2348031234567@s.whatsapp.net")).toBe("2348031234567");
  });
});

describe("ValueJet seat gone while saving (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the group is told it's sold out, sees what's available, and the pick is booked", async () => {
    const vj = { ...details, airline: "VALUEJET" };
    const { sent, say, api } = setup([
      { status: "ready", request: vj, flight: { departureTime: "07:10", label: "07:10 AM" } },
      { status: "choose", request: vj, askedTime: "07:00 AM", soldOut: "07:10 AM", flights: [{ departureTime: "11:10", label: "11:10 AM", price: "₦98,000" }] } as ReadResult,
      { status: "ready", request: vj, flight: { departureTime: "11:10", label: "11:10 AM" } },
    ]);
    api.logins = vi.fn(async () => [{ userId: "u-mohammed", name: "Mohammed" }]);
    api.job = vi.fn(async () => ({ status: "FAILED", error: { message: "SEAT_GONE: the seat on the 07:10 flight is no longer available (CHECK ITIN/PAX)" } })) as never;
    await say("B ValueJet ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com");
    await vi.advanceTimersByTimeAsync(6000);
    const readCalls = (api.read as ReturnType<typeof vi.fn>).mock.calls;
    expect(readCalls[1][4]).toEqual(["07:10"]);
    expect(sent.find((s) => s.chatId === GROUP && /sold out/.test(s.text))!.text).toBe(
      "The 07:10 AM ValueJet flight is sold out. Available:\n\n1. 11:10 AM – ₦98,000\n\nReply with the number or the time."
    );
    expect(sent.filter((s) => s.chatId === ROOM)).toEqual([]);
    api.job = vi.fn(async () => ({ status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 98000, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } })) as never;
    await say("1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.book).toHaveBeenLastCalledWith(expect.objectContaining({ departureTime: "11:10" }));
  });
});

describe("Future Fare on a later day (TDIS, 2026-12-27)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const ff = { ...details, airline: "AIRPEACE", date: "2027-01-08", futureFare: true };

  it("the day found is said with the times, and is the day booked", async () => {
    const { sent, say, api } = setup([
      { status: "choose", request: ff, askedTime: null, flights: [{ departureTime: "07:10", label: "07:10 AM", price: "₦252,200" }, { departureTime: "11:10", label: "11:10 AM", price: "₦252,200" }] } as ReadResult,
    ]);
    api.logins = vi.fn(async () => [{ userId: "u-mohammed", name: "Mohammed" }]);
    await say("B Air Peace future fare economy ABV-LOS, Mr John Okafor");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.find((s) => s.chatId === GROUP && /times:/.test(s.text))!.text).toMatch(/^Future Fare, Fri,? 8 Jan\n\nAir Peace times:/);
    await say("2");
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.book).toHaveBeenLastCalledWith(expect.objectContaining({ departureTime: "11:10", request: expect.objectContaining({ date: "2027-01-08" }) }));
  });

  it("no seats on any day: both ends of the search are said", async () => {
    const { sent, say } = setup([{ status: "none", request: { ...ff, date: "2027-01-06" }, lastDate: "2027-01-15" } as ReadResult]);
    await say("B Air Peace future fare economy ABV-LOS, Mr John Okafor");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.at(-1)!.text).toMatch(/^No Air Peace Future Fare seats ABV → LOS from Wed,? 6 Jan to Fri,? 15 Jan\.$/);
  });

  it("a seat gone while saving marks that day's flight only", async () => {
    const { say, api } = setup([
      { status: "ready", request: ff, flight: { departureTime: "07:10", label: "07:10 AM" } },
      { status: "none", request: ff, lastDate: "2027-01-15" } as ReadResult,
    ]);
    api.logins = vi.fn(async () => [{ userId: "u-mohammed", name: "Mohammed" }]);
    api.job = vi.fn(async () => ({ status: "FAILED", error: { message: "SEAT_GONE: gone" } })) as never;
    await say("B Air Peace future fare economy ABV-LOS, Mr John Okafor");
    await vi.advanceTimersByTimeAsync(6000);
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[1][4]).toEqual(["2027-01-08 07:10"]);
  });
});

describe("Q USF: United USF fares, control room only (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the fares go to the control room, nothing to the group", async () => {
    const { sent, say, api } = setup([]);
    api.usfQuote = vi.fn(async () => ({ legs: [{ route: "ABV-LOS", date: "2026-12-20", lines: ["07:30 USF ₦98,000 · normal portal ₦120,000", "13:00 at sold out"], noPromo: false }] }));
    expect(await say("Q USF ABV-LOS 20 Dec")).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(api.usfQuote).toHaveBeenCalledWith({ text: "ABV-LOS 20 Dec" });
    expect(sent.filter((s) => s.chatId === GROUP)).toEqual([]);
    expect(sent.at(-1)!.chatId).toBe(ROOM);
    expect(sent.at(-1)!.text).toContain("13:00 at sold out");
    expect(sent.at(-1)!.text).toContain("Don's group");
  });

  it("replying to a message passes it along; a failure goes to the control room", async () => {
    const { sent, say, api } = setup([]);
    api.usfQuote = vi.fn(async () => {
      throw new Error("No United USF login is saved yet");
    });
    await say("quote usf", { quoted: { messageId: "x", text: "ABV to Lagos 20 Dec" } });
    await vi.advanceTimersByTimeAsync(10);
    expect(api.usfQuote).toHaveBeenCalledWith({ text: "", quoted: "ABV to Lagos 20 Dec" });
    expect(sent.filter((s) => s.chatId === GROUP)).toEqual([]);
    expect(sent.at(-1)!.text).toContain("No United USF login is saved yet");
  });

  it("sold out on USF: the group is told there's no promo; prices still to the control room", async () => {
    const { sent, say, api } = setup([]);
    api.usfQuote = vi.fn(async () => ({ legs: [{ route: "ABV-LOS", date: "2026-12-20", lines: ["07:20 at sold out"], noPromo: true }] }));
    await say("Q USF ABV-LOS 20 Dec");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["No promo on this route."]);
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("07:20 at sold out");
  });

  it("return: only the sold-out leg is named to the group", async () => {
    const { sent, say, api } = setup([]);
    api.usfQuote = vi.fn(async () => ({
      legs: [
        { route: "ABV-LOS", date: "2026-12-20", lines: ["07:30 USF ₦98,000 · normal portal ₦120,000"], noPromo: false },
        { route: "LOS-ABV", date: "2026-12-27", lines: ["09:00 at sold out"], noPromo: true },
      ],
    }));
    await say("Q USF ABV-LOS 20 Dec return 27 Dec");
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual(["No promo on LOS → ABV 27 Dec 2026."]);
    const room = sent.find((s) => s.chatId === ROOM)!.text;
    expect(room).toContain("ABV → LOS");
    expect(room).toContain("LOS → ABV");
  });

  it("Q without USF is not taken", () => {
    expect(isUsfQuote("Q ABV-LOS 20 Dec")).toBe(false);
    expect(isUsfQuote("Q USF ABV-LOS")).toBe(true);
    expect(isUsfQuote("q: usf abv los")).toBe(true);
    expect(isUsfQuote("Q usfabv")).toBe(false);
  });
});

describe("B USF: United on the USF login (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("USF logins, no price for the group, both prices to the control room", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:10", label: "07:10 AM", price: "₦95,000" } }]);
    await say("B USF ABV to LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatch(/^United ABV to LOS/);
    expect(api.logins).toHaveBeenCalledWith("UNITED_USF");
    expect(sent.find((s) => s.chatId === ROOM)!.text).toContain("United USF booking request");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ airline: "UNITED_USF" }) }));
    await vi.advanceTimersByTimeAsync(6000);
    const pic = sent.find((s) => s.image)!;
    expect(pic.chatId).toBe(GROUP);
    expect(pic.text).toBe("*Kindly confirm the itinerary before advising issuance*");
    const note = sent.filter((s) => s.chatId === ROOM).at(-1)!.text;
    expect(note).toContain("USF book on hold — Don's group");
    expect(note).toContain("Selling at ₦95,000 per adult on the normal portal, booked at ₦150,000 on USF.");
    expect(note).toContain("Kindly advise pax.");
  });
});

describe("reset in the control room (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a failed booking is started again with the same login and a fresh sign-in", async () => {
    const { sent, say, roomSay, api } = setup([{ status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } }]);
    api.forgetSessions = vi.fn(async () => {});
    (api.job as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "FAILED", error: { message: "locator.waitFor: Timeout 15000ms exceeded." } });
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.at(-1)!.text).toContain("failed");

    expect(await roomSay("reset")).toBe(true);
    expect(api.forgetSessions).toHaveBeenCalledWith({ userId: "u-florence", airline: "UNITED" });
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).toContain("again from the start");
    expect(api.book).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.find((s) => s.image)!.chatId).toBe(GROUP);

    await roomSay("reset");
    expect(sent.at(-1)!.text).toBe("Nothing to reset: no booking failed in the last 6 hours.");
  });

  it("a search that failed is searched again on reset (TDIS, 2026-12-21)", async () => {
    const { sent, say, roomSay, api } = setup([
      { status: "error", message: "Couldn't search AIRPEACE: signed in somewhere else", request: details },
      { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } },
    ]);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).toContain("signed in somewhere else");
    await roomSay("reset");
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).not.toContain("Nothing to reset");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
  });

  it("a newer B that failed while reading is read again; the older failed booking is not booked (TDIS, 2026-12-21)", async () => {
    const newer = { ...details, passengers: [{ title: "Mr", firstName: "Edegbo", lastName: "Idrisu" }] };
    const { sent, say, roomSay, api } = setup([
      { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } },
      { status: "ready", request: newer, flight: { departureTime: "18:55", label: "06:55 PM" } },
    ]);
    api.forgetSessions = vi.fn(async () => {});
    (api.job as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "FAILED", error: { message: "locator.waitFor: Timeout 15000ms exceeded." } });
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    await roomSay("1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.book).toHaveBeenCalledTimes(1);

    const read = api.read as ReturnType<typeof vi.fn>;
    const queued = read.getMockImplementation()!;
    read.mockRejectedValueOnce(new Error("This operation was aborted"));
    await say("B United LOS ABV today 6:55pm Mr Edegbo Idrisu 0903 e@x.com");
    read.mockImplementation(queued);

    await roomSay("reset");
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).not.toContain("again from the start");
    expect(read.mock.calls.at(-1)![0]).toContain("Edegbo");
    // The newer request is booked, never the older John Okafor one again.
    const booked = (api.book as ReturnType<typeof vi.fn>).mock.calls.slice(1).map((c) => JSON.stringify(c));
    expect(booked.length).toBeGreaterThan(0);
    for (const b of booked) expect(b).not.toContain("Okafor");
  });

  it("reset outside the control room is not taken", async () => {
    const { say } = setup([]);
    expect(isResetCommand("reset")).toBe(true);
    expect(isResetCommand("Retry")).toBe(true);
    expect(isResetCommand("reset my password")).toBe(false);
    expect(await say("reset")).toBe(false);
  });
});

describe("Please send: only a real answer counts (TDIS, 2026-12-18)", () => {
  const missingAirline = { status: "missing", missing: ["airline"], request: { ...details, airline: null } } as ReadResult;
  it("staff chat and 'copy' are left alone; the customer's own answer is taken", async () => {
    const { sent, say, api } = setup([
      missingAirline,
      missingAirline, // "Available flight is 9:30pm" fills in nothing
      { status: "ready", request: details, flight: { departureTime: "21:00", label: "09:00 PM" } },
    ]);
    // Shola replies "B" to the customer's message.
    await say("B", { senderId: "shola@lid", quoted: { messageId: "q1", text: "Husna Sanusi Zainab Ahmad nagoggo ...", senderId: "saeed@lid" } });
    const groupTexts = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
    expect(groupTexts()).toEqual(["Copy", "Kindly advise airline."]);
    await say("Kindly advice airline boss", { senderId: "shola@lid" });
    await say("@2349031729246 kindly advise airline", { senderId: "shola@lid" });
    await say("Copy", { senderId: "shola@lid" });
    expect(api.read).toHaveBeenCalledTimes(1);
    await say("Available flight is 9:30pm", { senderId: "shola@lid" });
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(groupTexts()).toEqual(["Copy", "Kindly advise airline."]); // nothing more said
    await say("United 9pm", { senderId: "saeed@lid" });
    const last = (api.read as ReturnType<typeof vi.fn>).mock.calls[2][0] as string;
    expect(last).toContain("United 9pm");
    expect(last).not.toContain("9:30pm"); // the message that filled nothing was dropped
    expect(groupTexts()).toEqual(["Copy", "Kindly advise airline.", "Copy"]);
    expect(sent.some((s) => s.chatId === ROOM)).toBe(true);
  });
  it("a reply without the missing detail: what is still needed is said once, then quiet (TDIS, 2026-12-20)", async () => {
    const noTitle = { status: "missing", missing: ["title (Mr/Mrs/Ms/Miss) for ADA OBI"], request: details } as ReadResult;
    const { sent, say, api } = setup([
      noTitle,
      noTitle,
      noTitle,
      { status: "ready", request: details, flight: { departureTime: "21:00", label: "09:00 PM" } },
    ]);
    const groupTexts = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
    await say("B United 9pm Ada Obi", { senderId: "shola@lid" });
    const asked = ["Copy", "Please send:\n• title (Mr/Mrs/Ms/Miss) for ADA OBI"];
    expect(groupTexts()).toEqual(asked);
    await say("that is the full name", { senderId: "shola@lid" }); // no details in it: not read at all (2026-12-21)
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(groupTexts()).toEqual(asked);
    await say("she is going tomorrow", { senderId: "shola@lid" });
    const reminded = [...asked, "Still need:\n• title (Mr/Mrs/Ms/Miss) for ADA OBI"];
    expect(groupTexts()).toEqual(reminded);
    await say("the flight is 9pm", { senderId: "shola@lid" });
    expect(api.read).toHaveBeenCalledTimes(3);
    expect(groupTexts()).toEqual(reminded); // said once only
    await say("Mrs Ada Obi", { senderId: "shola@lid" });
    expect(groupTexts()[3]).toBe("Copy");
    const last = (api.read as ReturnType<typeof vi.fn>).mock.calls[3][0] as string;
    expect(last).not.toContain("full name");
  });
  it("isChatter", () => {
    for (const t of ["ok", "Copy", "noted.", "thanks", "👍", "Kindly advise airline boss", "pls confirm"]) expect(isChatter(t)).toBe(true);
    for (const t of ["Aero 9pm", "United", "08031234567", "Mr John Okafor"]) expect(isChatter(t)).toBe(false);
  });
});

describe("a cabin for each way (TDIS, 2026-12-17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the control room sees both cabins, and the booking carries them", async () => {
    const request = { ...details, airline: "VALUEJET", returnDate: "2099-01-09", cabin: "BUSINESS" as const, returnCabin: "ECONOMY" as const };
    const { sent, say, roomSay, api } = setup([
      { status: "ready", request, flight: { departureTime: "07:00", label: "07:00 AM" }, returnFlight: { departureTime: "18:00", label: "06:00 PM" } } as never,
    ]);
    await say("B ValueJet ABV-LOS 2 Jan business, return 9 Jan economy, Mr John Okafor 0803 j@x.com");
    const ask = sent.find((s) => s.chatId === ROOM)!.text;
    expect(ask).toContain("Outbound Business class, return Economy");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ cabin: "BUSINESS", returnCabin: "ECONOMY" }) }));
  });
});

describe("a picked login lasts the shift (TDIS, 2026-12-18)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T06:30:00Z")); // Monday 7:30 AM Lagos, shift ends 9 AM
  });
  afterEach(() => vi.useRealTimers());
  const ready = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } } as ReadResult;
  const B = "B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com";

  it("the next booking in the shift uses the same login without asking", async () => {
    const { sent, say, roomSay, api } = setup([ready, ready]);
    await say(B);
    await roomSay("2");
    await vi.advanceTimersByTimeAsync(6000); // the first booking finishes
    // The pick is kept quietly: no "login is used for ..." message (TDIS, 2026-12-19).
    expect(sent.some((s) => /login is used for/.test(s.text))).toBe(false);
    const asked = sent.filter((s) => s.chatId === ROOM && /Which login/i.test(s.text)).length;
    await say(B);
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.filter((s) => s.chatId === ROOM && /Which login/i.test(s.text)).length).toBe(asked);
    // Nothing about the second booking in the control room (TDIS, 2026-12-19).
    expect(sent.filter((s) => s.chatId === ROOM).length).toBe(2); // the first one's question and "On it"
    expect((api.book as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { userId: string }).userId)).toEqual(["u-mohammed", "u-mohammed"]);
  });

  it("after the shift ends, or after \"change login\", the control room is asked again", async () => {
    const { sent, say, roomSay } = setup([ready, ready, ready]);
    const asks = () => sent.filter((s) => s.chatId === ROOM && /Which login/i.test(s.text)).length;
    await say(B);
    await roomSay("1");
    await roomSay("change login");
    expect(sent.some((s) => /next booking asks for a login again/.test(s.text))).toBe(true);
    await say(B);
    await vi.advanceTimersByTimeAsync(10);
    expect(asks()).toBe(2);
    await roomSay("2");
    vi.setSystemTime(new Date("2026-12-21T08:01:00Z")); // 9:01 AM: new shift
    await say(B);
    await vi.advanceTimersByTimeAsync(10);
    expect(asks()).toBe(3);
  });

  const users = (api: DeskApi) => (api.book as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { userId: string }).userId);
  const enugu = { ...ready, request: { ...details, airline: "ENUGU" } } as ReadResult;

  it("one pick is used on every airline (TDIS, 2026-12-19)", async () => {
    const { sent, say, roomSay, api } = setup([ready, enugu]);
    await say(B);
    await roomSay("2");
    await say("B Enugu ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com"); // United still running: another airline's login isn't busy
    await vi.advanceTimersByTimeAsync(10);
    expect(users(api)).toEqual(["u-mohammed", "u-mohammed"]);
    expect(sent.filter((s) => s.chatId === ROOM && /Which login/i.test(s.text)).length).toBe(1);
  });

  it("the picked login is busy: a second account is asked for, then kept as the second", async () => {
    const { sent, say, roomSay, api } = setup([ready, ready, ready]);
    await say(B);
    await roomSay("2");
    await say(B);
    await vi.advanceTimersByTimeAsync(10);
    const ask = sent.filter((s) => s.chatId === ROOM).at(-1)!.text;
    expect(ask).toContain("Mohammed's login is on another booking. Pick a second account.");
    expect(ask).toContain("1. Florence");
    expect(ask).not.toContain("2. Mohammed");
    await roomSay("1");
    expect(users(api)).toEqual(["u-mohammed", "u-florence"]);
    await vi.advanceTimersByTimeAsync(6000); // both free again: the first choice is used
    await say(B);
    await vi.advanceTimersByTimeAsync(10);
    expect(users(api).at(-1)).toBe("u-mohammed");
  });

  it("nobody picks a second account: it goes ahead once the first is free", async () => {
    const { say, roomSay, api } = setup([ready, ready]);
    await say(B);
    await roomSay("2");
    await say(B);
    await vi.advanceTimersByTimeAsync(6000);
    expect(users(api)).toEqual(["u-mohammed", "u-mohammed"]);
    expect(await roomSay("1")).toBe(false); // nothing left to pick
  });

  it('"change login United" leaves the other airlines on the pick', async () => {
    const { say, roomSay, api } = setup([ready, ready, enugu]);
    await say(B);
    await roomSay("2");
    await vi.advanceTimersByTimeAsync(6000);
    await roomSay("change login United");
    await say(B);
    await roomSay("1");
    await say("B Enugu ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    await vi.advanceTimersByTimeAsync(10);
    expect(users(api)).toEqual(["u-mohammed", "u-florence", "u-mohammed"]);
  });
});

describe("airline we don't book, private chats (TDIS, 2026-12-18)", () => {
  it("an airline we don't book in the answer ends it quietly; a new B starts again", async () => {
    const { sent, say, api } = setup([
      { status: "missing", missing: ["airline"], request: { ...details, airline: null } },
      { status: "missing", missing: ["airline — we book on hold for United, ValueJet (not Aero)"], request: { ...details, airline: null } },
      { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } },
    ]);
    const groupTexts = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
    await say("B ABV LOS 2 Jan Mr John Okafor 0803 j@x.com");
    expect(groupTexts()).toEqual(["Copy", "Kindly advise airline."]);
    await say("Aero 9pm");
    expect(groupTexts()).toEqual(["Copy", "Kindly advise airline."]);
    await say("United 9pm"); // nothing is waiting any more
    expect(api.read).toHaveBeenCalledTimes(2);
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com");
    expect(sent.some((s) => s.chatId === ROOM)).toBe(true);
  });

  it("a private chat always asks the control room, with a warning; disregard drops it", async () => {
    const ready = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } } as ReadResult;
    const { sent, say, roomSay, api } = setup([ready, ready]);
    const dm = { chatId: "2348031234567@s.whatsapp.net", isGroup: false, senderId: "2348031234567@s.whatsapp.net" };
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com", dm);
    const ask = sent.filter((s) => s.chatId === ROOM).at(-1)!.text;
    expect(ask).toContain("⚠️ PRIVATE CHAT");
    expect(ask).toContain("+2348031234567");
    await roomSay("disregard");
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).toBe("Disregarded: a private chat.");
    expect(api.book).not.toHaveBeenCalled();
    expect(sent.filter((s) => s.chatId === dm.chatId).map((s) => s.text)).toEqual(["Copy"]);
    // Asked again even when a login was picked for the shift in a group.
    await say("B United ABV LOS 2 Jan 7am Mr John Okafor 0803 j@x.com", dm);
    expect(sent.filter((s) => s.chatId === ROOM).at(-1)!.text).toContain("⚠️ PRIVATE CHAT");
    await roomSay("1");
    expect(api.book).toHaveBeenCalledTimes(1);
  });
});

describe("picking a listed flight by its time", () => {
  const flights = [
    { departureTime: "07:30", label: "07:30 AM" },
    { departureTime: "16:10", label: "04:10 PM" },
    { departureTime: "16:50", label: "04:50 PM" },
  ];
  it("7am books the 7:30 flight; 4pm is asked, then 4:50 books it", async () => {
    for (const [first, then, time] of [["7am", null, "07:30"], ["4pm", "4 50", "16:50"]] as const) {
      const { sent, say, roomSay, api } = setup([{ status: "choose", request: details, flights, askedTime: "05:00 AM" }]);
      await say("B United ABV to LOS 2 Jan 5am, Mr John Okafor, 08031234567, john@example.com");
      expect(await say("thanks boss")).toBe(false);
      expect(await say(first)).toBe(true);
      if (then) {
        expect(sent.pop()!.text).toBe("Which one?\n2. 04:10 PM\n3. 04:50 PM\n\nReply with the full time, e.g. 7:30am.");
        expect(api.book).not.toHaveBeenCalled();
        await say(then);
      }
      await roomSay("1");
      expect(api.book).toHaveBeenCalledWith(expect.objectContaining({ departureTime: time }));
    }
  });
});

describe("passengers in different cabins: a booking each (TDIS, 2026-12-20)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const text = "B United Abv los 12pm 2 Jan\nBusiness class: Elijah Friday\nEconomy\nAKINBO Oluwatosin\n0803 j@x.com";
  const business = { ...details, cabin: "BUSINESS" as const, passengers: [{ title: "Mr", firstName: "Elijah", lastName: "Friday" }] };
  const economy = { ...details, cabin: "ECONOMY" as const, passengers: [{ title: "Ms", firstName: "Oluwatosin", lastName: "AKINBO" }] };
  const noon = { departureTime: "12:00", label: "12:00 PM", price: "₦100,000" };
  const ready = (request: typeof business | typeof economy): ReadResult => ({ status: "ready", request, flight: noon });
  const choose = (request: typeof business | typeof economy): ReadResult => ({ status: "choose", request, askedTime: "12:00 PM", flights: [{ departureTime: "08:15", label: "08:15 AM", price: "₦90,000" }] });

  function splitSetup(checks: (r: { cabin?: string; airline: string | null }) => ReadResult, requests: object[] = [business, economy], first: ReadResult[] = []) {
    const s = setup([...first, { status: "split", requests } as ReadResult]);
    s.api.check = vi.fn(async (r) => checks(r));
    const booked = () => (s.api.book as ReturnType<typeof vi.fn>).mock.calls.map(([b]) => `${b.request.airline} ${b.request.cabin} ${b.request.passengers[0].lastName} ${b.departureTime} ${b.userId}`);
    return { ...s, booked };
  }
  const both = (r: { cabin?: string }) => ready(r.cabin === "BUSINESS" ? business : economy);

  it("one airline: two bookings, the second on another account", async () => {
    const { say, roomSay, sent, booked, api } = splitSetup(both);
    await say(text);
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[0][5]).toEqual({ text: text.slice(2) });
    expect(sent.filter((s) => s.chatId === GROUP).map((s) => s.text)).toEqual([
      "Copy",
      "This is 2 bookings:\n\n1. Business class: Mr Elijah Friday\n\n2. Economy: Ms Oluwatosin AKINBO\n\nI will do them one after the other. No need to send them again.",
    ]);
    await roomSay("1");
    await roomSay("1");
    expect(booked()).toEqual(["UNITED BUSINESS Friday 12:00 u-florence", "UNITED ECONOMY AKINBO 12:00 u-mohammed"]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent.filter((s) => s.image)).toHaveLength(2);
  });
  it("two airlines: both booked at the same time after one login pick", async () => {
    const vk = { ...business, airline: "VALUEJET" };
    const { say, roomSay, booked } = splitSetup((r) => (r.airline === "VALUEJET" ? { ...ready(business), request: vk } as ReadResult : ready(economy)), [vk, economy]);
    await say(text);
    await roomSay("1");
    expect(booked()).toEqual(["VALUEJET BUSINESS Friday 12:00 u-florence", "UNITED ECONOMY AKINBO 12:00 u-florence"]);
  });
  it("a question about one doesn't hold up the other, and says which it is about", async () => {
    const { say, roomSay, sent, booked } = splitSetup((r) => (r.cabin === "BUSINESS" ? choose(business) : ready(economy)));
    await say(text);
    const asked = sent.filter((s) => s.chatId === GROUP).at(-1)!.text;
    expect(asked).toContain("*Business class — Mr Elijah Friday*");
    await roomSay("1");
    expect(booked()).toEqual(["UNITED ECONOMY AKINBO 12:00 u-florence"]);
    await say("1");
    await roomSay("1");
    expect(booked()[1]).toBe("UNITED BUSINESS Friday 08:15 u-mohammed");
  });
  it("questions about both are asked one after the other", async () => {
    const { say, sent } = splitSetup((r) => choose(r.cabin === "BUSINESS" ? business : economy));
    await say(text);
    const group = () => sent.filter((s) => s.chatId === GROUP).map((s) => s.text);
    expect(group().filter((t) => t.includes("Available"))).toHaveLength(1);
    await say("1");
    expect(group().filter((t) => t.includes("Available"))).toHaveLength(2);
    expect(group().at(-1)).toContain("*Economy — Ms Oluwatosin AKINBO*");
  });
  it("a failed search on one leaves the other", async () => {
    const { say, roomSay, sent, booked } = splitSetup((r) => {
      if (r.cabin === "BUSINESS") throw new Error("search down");
      return ready(economy);
    });
    await say(text);
    expect(sent.some((s) => s.chatId === ROOM && s.text.includes("search down"))).toBe(true);
    await roomSay("1");
    expect(booked()).toEqual(["UNITED ECONOMY AKINBO 12:00 u-florence"]);
  });
  it("missing details are asked once, and the answer is sent apart from the request", async () => {
    const { say, sent, api } = splitSetup(both, [business, economy], [{ status: "missing", missing: ["email address"], request: business }]);
    await say(text);
    await say("john@example.com");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[1][5]).toEqual({ text: text.slice(2), answers: "john@example.com" });
    expect(sent.filter((s) => s.text.startsWith("Please send"))).toHaveLength(1);
    expect(sent.some((s) => s.chatId === ROOM && s.text.includes("Business class"))).toBe(true);
  });
  it("a new B in the group replaces both", async () => {
    const { say, roomSay, booked, api } = splitSetup(both);
    await say(text);
    (api.read as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ready", request: details, flight: noon });
    await say("B United ABV LOS 2 Jan 12pm Mr John Okafor 0803 j@x.com");
    await roomSay("1");
    await roomSay("1");
    expect(booked()).toEqual(["UNITED undefined Okafor 12:00 u-florence"]);
  });
  it("an ordinary request is read as before", async () => {
    const { say, api } = setup([{ status: "ready", request: details, flight: noon }]);
    await say("B United ABV LOS 2 Jan business Mr John Okafor 0803 j@x.com");
    expect((api.read as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(3);
  });
});

describe("multi-city: a one-way booking per journey (TDIS, 2026-12-21)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const text = "B\n\nMr Okafor Ada\nWarri - Lagos Dec 26th 12:35pm\nLagos - Abuja Jan 2nd 10:50am\nEnugu Air\n08031234567\nx@gmail.com";
  const who = [{ title: "Mr", firstName: "Ada", lastName: "Okafor" }];
  const first = { ...details, airline: "ENUGU", origin: "QRW", destination: "LOS", date: "2026-12-26", time: "12:35", returnDate: null, passengers: who };
  const second = { ...details, airline: "ENUGU", origin: "LOS", destination: "ABV", date: "2027-01-02", time: "10:50", returnDate: null, passengers: who };

  it("asks the reader to split it, and a question names the journey it is about", async () => {
    const s = setup([{ status: "split", requests: [first, second] } as ReadResult]);
    s.api.check = vi.fn(async (r: { origin: string | null }) =>
      r.origin === "QRW"
        ? ({ status: "ready", request: first, flight: { departureTime: "12:35", label: "12:35 PM", price: "₦120,000" } } as ReadResult)
        : ({ status: "choose", request: second, askedTime: "10:50 AM", flights: [{ departureTime: "08:00", label: "08:00 AM", price: "₦126,301" }] } as ReadResult)
    );
    await s.say(text);
    expect((s.api.read as ReturnType<typeof vi.fn>).mock.calls[0][5]).toEqual({ text: text.slice(3) });
    const asked = s.sent.filter((m) => m.chatId === GROUP).at(-1)!.text;
    expect(asked).toContain("*LOS to ABV, 2 Jan 2027 — Mr Ada Okafor*");
    expect(asked).not.toMatch(/return/i);
  });

  function legsSetup(airline: string) {
    const a = { ...first, airline }, b = { ...second, airline };
    const s = setup([{ status: "split", requests: [a, b] } as ReadResult]);
    s.api.check = vi.fn(async (r: { origin: string | null }) =>
      r.origin === "QRW"
        ? ({ status: "ready", request: a, flight: { departureTime: "12:35", label: "12:35 PM", price: "₦120,000" } } as ReadResult)
        : ({ status: "choose", request: b, askedTime: "10:50 AM", flights: [{ departureTime: "08:00", label: "08:00 AM", price: "₦126,301" }, { departureTime: "10:50", label: "10:50 AM", price: "₦196,301" }] } as ReadResult)
    );
    const books = () => (s.api.book as ReturnType<typeof vi.fn>).mock.calls.map(([x]) => x);
    return { ...s, books };
  }

  it("Enugu Air: every journey on one booking, after each journey's flight is picked", async () => {
    const s = legsSetup("ENUGU");
    await s.say(text);
    const room = () => s.sent.filter((m) => m.chatId !== GROUP).map((m) => m.text);
    expect(room().join("\n")).not.toContain("QRW"); // nothing goes to the control room before every flight is picked
    await s.say("2");
    const summary = room().join("\n");
    expect(summary).toContain("1. QRW → LOS");
    expect(summary).toContain("2. LOS → ABV");
    expect(summary).toContain("10:50 AM");
    await s.roomSay("1");
    expect(s.books()).toHaveLength(1);
    expect(s.books()[0].request.legs).toEqual([
      { origin: "QRW", destination: "LOS", date: "2026-12-26", time: "12:35" },
      { origin: "LOS", destination: "ABV", date: "2027-01-02", time: "10:50" },
    ]);
    expect(s.books()[0].departureTime).toBe("12:35");
  });

  it("Enugu Air: still one booking when a journey has the names the other way round", async () => {
    const s = setup([{ status: "split", requests: [first, { ...second, passengers: [{ title: "Mr", firstName: "Okafor", lastName: "Ada" }] }] } as ReadResult]);
    s.api.check = vi.fn(async (r: { origin: string | null }) =>
      ({ status: "ready", request: r.origin === "QRW" ? first : second, flight: { departureTime: r.origin === "QRW" ? "12:35" : "10:50", label: "x", price: "₦1" } }) as ReadResult
    );
    await s.say(text);
    await s.roomSay("1");
    const books = (s.api.book as ReturnType<typeof vi.fn>).mock.calls;
    expect(books).toHaveLength(1);
    expect(books[0]![0].request.legs).toHaveLength(2);
  });

  it("another airline: a booking per journey", async () => {
    const s = legsSetup("UNITED");
    await s.say(text);
    await s.roomSay("1");
    await s.say("2");
    await s.roomSay("1");
    expect(s.books().map((b) => [b.request.origin, b.request.legs])).toEqual([["QRW", undefined], ["LOS", undefined]]);
  });
});

describe("seats left on alternatives (TDIS, 2026-12-22)", () => {
  it("said with the price, never guessed", async () => {
    const { flightChoiceLine } = await import("./bookingDesk");
    expect(flightChoiceLine({ departureTime: "10:30", label: "10:30am", price: "₦450,000", seatsLeft: 2 }, "BUSINESS")).toBe("10:30am – ₦450,000 – 2 seats left");
    expect(flightChoiceLine({ departureTime: "10:30", label: "10:30am", price: "₦450,000" }, "BUSINESS")).toBe("10:30am – ₦450,000");
    expect(flightChoiceLine({ departureTime: "14:15", label: "2:15pm", price: null, offer: { cabin: "BUSINESS", name: "Business class", price: "₦480,000", seatsLeft: 1 } }, "ECONOMY")).toBe("2:15pm – no economy, Business class ₦480,000 – 1 seat left");
  });
});

describe("C replying to a B cancels it quietly (TDIS, 2026-12-24)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const ready: ReadResult = { status: "ready", request: details, flight: { departureTime: "07:00", label: "07:00 AM" } };
  const quote = (messageId: string, text = "B United ABV-LOS") => ({ quoted: { messageId, text } });
  const inGroup = (sent: { chatId: string; text: string }[]) => sent.filter((m) => m.chatId === GROUP).map((m) => m.text);
  const one = [{ userId: "u-florence", name: "Florence" }];
  const running = (s: ReturnType<typeof setup>, stops: boolean) => {
    s.api.logins = vi.fn(async () => one);
    const state = { status: "RUNNING" };
    s.api.job = vi.fn(async () => (state.status === "SUCCESS" ? { status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 1, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } } : { status: state.status, error: { message: "x", detail: "Confirmation page never appeared" } }) as never);
    s.api.cancel = vi.fn(async () => { if (stops) state.status = "CANCELLED"; return stops; });
    return state;
  };

  it("still booking: stopped, nothing more in the group or the control room, and the login is free", async () => {
    const s = setup([ready, ready]);
    running(s, true);
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await vi.advanceTimersByTimeAsync(3000);
    const before = s.sent.length;
    expect(await s.say("c", quote("b1"))).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.api.cancel).toHaveBeenCalledWith("job1");
    expect(s.sent.length).toBe(before);
    await s.roomSay("reset");
    expect(s.api.book).toHaveBeenCalledTimes(1); // reset doesn't bring it back
    await s.say("B United ABV-LOS", { messageId: "b2" });
    expect(s.api.book).toHaveBeenCalledTimes(2);
  });

  it("already being saved: ignored, the itinerary comes as usual", async () => {
    const s = setup([ready]);
    const state = running(s, false);
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await s.say("Cancel", quote("b1"));
    state.status = "SUCCESS";
    await vi.advanceTimersByTimeAsync(5000);
    expect(inGroup(s.sent)).toContain("ABC123");
    const before = s.sent.length;
    expect(await s.say("C", quote("b1"))).toBe(true); // done already
    expect(s.sent.length).toBe(before);
  });

  it("too late to stop and it failed: the control room checks the portal, the group hears nothing", async () => {
    const s = setup([ready]);
    const state = running(s, false);
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await s.say("C", quote("b1"));
    const group = inGroup(s.sent).length;
    state.status = "FAILED";
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.sent.at(-1)).toMatchObject({ chatId: ROOM, text: expect.stringContaining("Please check Florence's United portal") });
    expect(inGroup(s.sent).length).toBe(group);
  });

  it("C while the booking is being started: stopped as soon as it has a number", async () => {
    const s = setup([ready]);
    running(s, true);
    let go!: () => void;
    s.api.book = vi.fn(() => new Promise<{ jobId: string; status: string }>((r) => (go = () => r({ jobId: "job1", status: "PENDING" }))));
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await s.say("C", quote("b1"));
    expect(s.api.cancel).not.toHaveBeenCalled();
    go();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.api.cancel).toHaveBeenCalledWith("job1");
  });

  it("while the request is being read: nothing is booked or said", async () => {
    const s = setup([]);
    let done!: (r: ReadResult) => void;
    s.api.read = vi.fn(() => new Promise<ReadResult>((r) => (done = r)));
    const b = s.say("B United ABV-LOS", { messageId: "b1" });
    await vi.advanceTimersByTimeAsync(10);
    await s.say("C", quote("b1"));
    const before = s.sent.length;
    done(ready);
    await b;
    expect(s.api.book).not.toHaveBeenCalled();
    expect(s.sent.length).toBe(before);
  });

  it("waiting for a login: the control room is told, and its next number books the other request", async () => {
    const s = setup([ready, ready]);
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await s.say("B United ABV-LOS", { messageId: "b2", chatId: "other@g.us" });
    const group = inGroup(s.sent).length;
    await s.say("C", quote("b1"));
    expect(s.sent.at(-1)).toMatchObject({ chatId: ROOM, text: expect.stringContaining("Cancelled by the group, no login needed") });
    expect(inGroup(s.sent).length).toBe(group);
    await s.roomSay("1");
    expect(s.api.book).toHaveBeenCalledTimes(1);
    expect((s.api.book as ReturnType<typeof vi.fn>).mock.calls[0][0].sessionKey).toBe("whatsapp:other@g.us");
  });

  it("a bare B replying to the details: C works on either message, also after a correction", async () => {
    for (const target of ["details", "bare", "fix"]) {
      const s = setup([ready, ready]);
      running(s, true);
      await s.say("B", { messageId: "bare", quoted: { messageId: "details", text: "United ABV-LOS 7am Mr A B" } });
      if (target === "fix") await s.say("B 20 Dec", { messageId: "fix", quoted: { messageId: "bare", text: "B" } });
      expect(await s.say("C", quote(target))).toBe(true);
      expect(s.api.cancel).toHaveBeenCalled();
    }
  });

  it("a party booked in parts: C stops the parts not booked yet", async () => {
    const people = ["A", "B", "C"].map((n) => ({ title: "Mr", firstName: n, lastName: "X" }));
    const s = setup([{ ...ready, request: { ...details, passengers: people } } as ReadResult]);
    const state = running(s, false);
    let n = 0;
    s.api.job = vi.fn(async () => (n++ === 0 ? { status: "FAILED", error: { message: "", detail: "SEATS_SHORT:split:1:ECONOMY" } } : state.status === "SUCCESS" ? { status: "SUCCESS", result: { pnr: "ABC123", totalPayable: 1, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s" } } : { status: "RUNNING" }) as never);
    await s.say("B United ABV-LOS", { messageId: "b1" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.api.book).toHaveBeenCalledTimes(2); // all three, then the one that fits
    await s.say("C", quote("b1"));
    state.status = "SUCCESS";
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.api.book).toHaveBeenCalledTimes(2); // the other two are never booked
    expect(inGroup(s.sent)).toContain("ABC123");
  });

  it("C that isn't a reply to a B is left alone", async () => {
    const s = setup([]);
    expect(await s.say("C")).toBe(false);
    expect(await s.say("C", quote("something else", "hello"))).toBe(false);
    expect(s.sent).toEqual([]);
  });
});
