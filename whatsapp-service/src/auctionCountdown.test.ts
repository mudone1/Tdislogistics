import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AuctionCountdown, STEPS, clock, fileAuctionStore, isAnimatedWebp, lagosToday, matching, parseAuctionCommand, readSticker, stickerFile, type AuctionState, type Group } from "./auctionCountdown";
import { sendTimedSticker } from "./timedSticker";

vi.mock("@whiskeysockets/baileys", () => ({ generateWAMessage: vi.fn(async (_jid: string, content: unknown) => ({ key: { id: "S1" }, message: content })) }));

const at = (hhmmss: string) => Date.parse(`2026-12-31T${hhmmss}+01:00`); // Lagos
const GROUPS: Group[] = [
  { id: "a@g.us", name: "Sample & TDIS" },
  { id: "b@g.us", name: "Sample Two & TDIS" },
  { id: "c@g.us", name: "Harbour Travels" },
  { id: "staff@g.us", name: "TDIS Ticketers" },
];
type Sent = { to: string; what: string; at: string };

function setup(start = "18:00:00", over: { saved?: AuctionState; others?: number } = {}) {
  let now = at(start);
  let disk = JSON.stringify(over.saved ?? { countdowns: [], questions: [], notes: [] });
  const sent: Sent[] = [];
  const told: string[] = [];
  const ctl = { ready: true, others: over.others ?? 0, fail: 0, hang: false, held: false, groups: GROUPS, missing: false, owner: "owner@lid" as string | null, diskFull: false };
  const make = () =>
    new AuctionCountdown(
      {
        room: () => "room@g.us",
        testChat: () => ctl.owner,
        tell: async (t) => (ctl.ready ? (told.push(t), `q${told.length}`) : null),
        sticker: async (to, file, wanted) => {
          if (ctl.held) return null;
          if (ctl.fail > 0) {
            ctl.fail--;
            throw new Error("upload failed");
          }
          if (!wanted()) throw new Error("not wanted");
          sent.push({ to, what: file.toString(), at: clock(now) + new Date(now).toISOString().slice(16, 19) });
          if (ctl.hang) return new Promise<string>(() => {});
          return "id";
        },
        groups: async () => ctl.groups,
        isStaffGroup: (id) => id === "staff@g.us",
        ready: () => ctl.ready,
        othersWaiting: () => ctl.others,
        read: (step) => {
          if (ctl.missing && step === 3) throw new Error("no file");
          return Buffer.from(String(step));
        },
        now: () => now,
        sleep: async (ms) => void (now += ms),
        limitMs: 20,
      },
      { load: () => JSON.parse(disk) as AuctionState, save: (s) => {
        if (ctl.diskFull) throw new Error("disk full");
        disk = JSON.stringify(s);
      } }
    );
  const h = {
    auction: make(),
    sent,
    told,
    ctl,
    last: () => told.at(-1) ?? "",
    say: async (text: string, senderId = "ada", quotedId: string | null = null, chatId = "room@g.us") => {
      const took = h.auction.take({ chatId, text, senderId, senderName: senderId, quotedId });
      await took;
      return took !== null;
    },
    /** Runs the clock second by second. */
    until: async (hhmmss: string) => {
      while (now < at(hhmmss)) {
        now += 1000;
        await h.auction.tick();
      }
    },
    jump: (hhmmss: string) => void (now = at(hhmmss)),
    restart: () => void (h.auction = make()),
    state: () => JSON.parse(disk) as AuctionState,
    steps: () => sent.map((s) => s.what).join(""),
  };
  return h;
}
async function scheduled(start = "18:00:00", command = "auction 6:30pm harbour travels") {
  const h = setup(start);
  await h.say(command);
  await h.say("yes");
  return h;
}

describe("auction countdown: sending", () => {
  it("sends all six, each at its own moment, to that group only", async () => {
    const h = await scheduled();
    await h.until("18:40:00");
    expect(h.sent).toEqual([
      { to: "c@g.us", what: "5", at: "6:25 PM:00" },
      { to: "c@g.us", what: "4", at: "6:26 PM:00" },
      { to: "c@g.us", what: "3", at: "6:27 PM:00" },
      { to: "c@g.us", what: "2", at: "6:28 PM:00" },
      { to: "c@g.us", what: "1", at: "6:29 PM:00" },
      { to: "c@g.us", what: "0", at: "6:30 PM:00" },
    ]);
    expect(h.state().countdowns).toEqual([]);
    expect(h.told).toHaveLength(2); // the question and "Scheduled", no chatter
  });
  it("starts late with the next sticker that is still right", async () => {
    const h = await scheduled("18:27:20");
    expect(h.last()).toContain("2 minutes, at 6:28 PM");
    await h.until("18:31:00");
    expect(h.steps()).toBe("210");
  });
  it("stops at once when cancelled midway", async () => {
    const h = await scheduled();
    await h.until("18:27:30");
    await h.say("auction cancel harbour travels");
    expect(h.last()).toContain("3 stickers had already gone out");
    await h.until("18:40:00");
    expect(h.steps()).toBe("543");
  });
  it("goes on after a restart midway, repeating nothing", async () => {
    const h = await scheduled();
    await h.until("18:26:30");
    h.restart();
    await h.until("18:27:10");
    h.restart();
    await h.until("18:31:00");
    expect(h.steps()).toBe("543210");
  });
  it("never repeats a sticker that was going out when the bot stopped", async () => {
    const h = await scheduled();
    await h.until("18:24:59");
    const saved = h.state();
    saved.countdowns[0]!.steps[5] = "sending";
    const again = setup("18:25:03", { saved });
    await again.until("18:31:00");
    expect(again.steps()).toBe("43210");
    expect(again.told.join()).toContain("may not have arrived");
  });
  it("sends nothing twice when checks overlap", async () => {
    const h = await scheduled();
    h.jump("18:25:00");
    await Promise.all([h.auction.tick(), h.auction.tick(), h.auction.tick()]);
    await h.auction.tick();
    expect(h.steps()).toBe("5");
  });
  it("skips a minute sticker over 15 seconds late, and says so", async () => {
    const h = await scheduled();
    await h.until("18:24:50");
    h.ctl.ready = false;
    await h.until("18:25:15");
    h.ctl.ready = true;
    await h.auction.tick();
    expect(h.steps()).toBe("5"); // exactly 15 seconds: still right
    h.ctl.ready = false;
    await h.until("18:26:16");
    h.ctl.ready = true;
    await h.until("18:26:20");
    expect(h.steps()).toBe("5");
    expect(h.last()).toContain("the 4 minute sticker was not sent");
    await h.until("18:31:00");
    expect(h.steps()).toBe("53210");
  });
  it('sends "ended" late, up to 30 minutes, then only tells the control room', async () => {
    for (const [back, steps] of [["19:00:00", "543210"], ["19:00:01", "54321"]] as const) {
      const h = await scheduled();
      await h.until("18:29:30");
      h.ctl.ready = false;
      h.jump(back);
      h.ctl.ready = true;
      await h.auction.tick();
      await h.auction.tick();
      expect(h.steps()).toBe(steps);
      expect(h.last().includes("Please tell the group yourself")).toBe(steps === "54321");
      expect(h.state().countdowns).toEqual([]);
    }
  });
  it("tries a failed send once more, then tells the control room and goes on", async () => {
    const h = await scheduled();
    h.ctl.fail = 1;
    await h.until("18:25:10");
    expect(h.steps()).toBe("5");
    h.ctl.fail = 2;
    await h.until("18:26:10");
    expect(h.steps()).toBe("5");
    expect(h.last()).toContain("4 minutes sticker could not be sent");
    await h.until("18:31:00");
    expect(h.steps()).toBe("53210");
  });
  it("doesn't repeat a send WhatsApp never confirmed", async () => {
    const h = await scheduled();
    h.ctl.hang = true;
    await h.until("18:25:05");
    h.ctl.hang = false;
    await h.until("18:25:20");
    expect(h.steps()).toBe("5");
    expect(h.last()).toContain("will not be sent again");
  });
  it("waits while sends are held back, without using up its tries", async () => {
    const h = await scheduled();
    h.ctl.held = true;
    await h.until("18:25:08");
    h.ctl.held = false;
    await h.until("18:25:09");
    expect(h.steps()).toBe("5");
  });
});

describe("auction countdown: commands", () => {
  it("schedules nothing without a yes from the same person", async () => {
    const h = setup();
    await h.say("auction 6:30pm harbour travels");
    expect(h.last()).toContain("*Harbour Travels*");
    expect(h.last()).toContain("*6:30 PM* today, Thursday");
    expect(await h.say("yes", "bola")).toBe(false); // left for the booking questions
    expect(await h.say("yes", "bola", "q1")).toBe(true);
    expect(h.last()).toContain("Only ada can confirm");
    expect(await h.say("Y")).toBe(false);
    await h.until("18:31:00");
    expect(h.sent).toEqual([]);
    expect(h.state().countdowns).toEqual([]);
  });
  it("ignores every command, and the yes, outside the control room", async () => {
    const h = setup();
    for (const c of ["auction 6:30pm harbour travels", "auction status", "auction test", "auction cancel harbour travels", "auction"]) expect(await h.say(c, "ada", null, "c@g.us")).toBe(false);
    expect(h.told).toEqual([]);
    await h.say("auction 6:30pm harbour travels");
    expect(await h.say("yes", "ada", "q1", "c@g.us")).toBe(false);
    await h.until("18:31:00");
    expect(h.sent).toEqual([]);
  });
  it("lets the question go after 5 minutes, after a no, and once the time has passed", async () => {
    const old = setup();
    await old.say("auction 6:30pm harbour travels");
    old.jump("18:05:01");
    await old.say("yes");
    expect(old.last()).toContain("more than 5 minutes old");
    const no = setup();
    await no.say("auction 6:30pm harbour travels");
    await no.say("no");
    expect(await no.say("yes")).toBe(false);
    const passed = setup("18:29:00");
    await passed.say("auction 6:30pm harbour travels");
    passed.jump("18:30:00");
    await passed.say("yes");
    expect(passed.last()).toContain("already passed");
    for (const h of [old, no, passed]) expect(h.state().countdowns).toEqual([]);
  });
  it("asks for a swipe when a booking question is waiting too", async () => {
    const h = setup("18:00:00", { others: 1 });
    await h.say("auction 6:30pm harbour travels");
    await h.say("yes");
    expect(h.last()).toContain("reply (swipe)");
    expect(h.state().countdowns).toEqual([]);
    expect(await h.say("yes", "ada", "a payment question")).toBe(false);
    await h.say("yes", "ada", "q1");
    expect(h.state().countdowns).toHaveLength(1);
  });
  it("asks when the group is unknown, unclear, or one of TDIS's own", async () => {
    const h = setup();
    await h.say("auction 6:30pm nowhere travels");
    expect(h.last()).toContain("not in any group");
    await h.say("auction 6:30pm samp");
    expect(h.last()).toMatch(/2 groups match[\s\S]*Sample & TDIS[\s\S]*Sample Two & TDIS/);
    await h.say("auction 6:30pm ticketers");
    expect(h.last()).toContain("staff groups");
    await h.say("auction 6:30pm");
    expect(h.last()).toContain("Which group?");
    h.ctl.groups = [...GROUPS, { id: "d@g.us", name: "harbour  travels" }];
    await h.say("auction 6:30pm harbour travels");
    expect(h.last()).toContain("rename one");
    expect(h.state().questions).toEqual([]);
  });
  it("asks for a new time when it has passed, never assuming tomorrow", async () => {
    const h = setup("18:30:00");
    for (const t of ["6:30pm", "6pm", "12:10am"]) {
      await h.say(`auction ${t} harbour travels`);
      expect(h.last()).toContain("already passed today");
    }
    expect(h.state().questions).toEqual([]);
  });
  it("allows one countdown per group, and several groups at once", async () => {
    const h = await scheduled();
    await h.say("auction 7pm harbour travels");
    expect(h.last()).toContain("already has a countdown, closing at 6:30 PM");
    await h.say("auction 6:30pm sample & tdis", "bola");
    await h.say("yes", "bola");
    await h.say("auction status");
    expect(h.last()).toMatch(/Harbour Travels[\s\S]*Sample & TDIS/);
    await h.until("18:31:00");
    expect(h.sent.filter((s) => s.to === "a@g.us")).toHaveLength(6);
    expect(h.sent.filter((s) => s.to === "c@g.us")).toHaveLength(6);
  });
  it("cancels only the one that is named", async () => {
    const h = await scheduled();
    await h.say("auction cancel");
    expect(h.last()).toContain("Nothing was stopped");
    await h.say("auction cancel sample");
    expect(h.last()).toContain("Nothing was stopped");
    expect(h.state().countdowns).toHaveLength(1);
  });
  it("shows all six in the owner's private chat only", async () => {
    const h = setup();
    await h.say("auction test");
    expect(h.steps()).toBe("543210");
    expect(new Set(h.sent.map((s) => s.to))).toEqual(new Set(["owner@lid"]));
    expect(h.last()).toContain("all six were sent to the owner");
    for (const chat of [null, "c@g.us"]) {
      const none = setup();
      none.ctl.owner = chat;
      await none.say("auction test");
      expect(none.sent).toEqual([]);
      expect(none.last()).toContain("send *news*");
    }
  });
  it("answers the owner's own test in private, telling the control room nothing", async () => {
    const h = setup();
    const answers: string[] = [];
    await h.auction.testInPrivate("owner@lid", async (t) => answers.push(t));
    expect(h.steps()).toBe("543210");
    expect(new Set(h.sent.map((s) => s.to))).toEqual(new Set(["owner@lid"]));
    expect(answers).toHaveLength(1);
    expect(h.told).toEqual([]);
  });
  it("never stops the bot: a full disk breaks neither the start nor a message, and sends nothing unsaved", async () => {
    const h = await scheduled();
    const saved = h.state();
    saved.countdowns[0]!.steps[5] = "sending";
    const again = setup("18:25:03", { saved });
    again.ctl.diskFull = true;
    expect(() => again.restart()).not.toThrow();
    again.jump("18:26:00");
    await again.auction.tick().catch(() => {});
    expect(again.sent).toEqual([]);
    h.ctl.diskFull = true;
    await h.say("auction 7pm sample & tdis").catch(() => {});
    expect(await h.say("hello")).toBe(false);
    h.ctl.diskFull = false;
    await h.say("auction 7pm sample & tdis");
    h.ctl.diskFull = true;
    expect(await h.say("yes")).toBe(true);
    expect(h.last()).toContain("nothing was changed");
  });
  it("refuses to start with a sticker missing", async () => {
    const h = setup();
    h.ctl.missing = true;
    await h.say("auction 6:30pm harbour travels");
    expect(h.last()).toContain("TDIS-Auction-sticker-3-min.webp");
    expect(h.state().questions).toEqual([]);
  });
  it("reads times in Lagos, whatever the server's timezone", () => {
    const zone = process.env.TZ;
    for (const tz of ["UTC", "America/New_York", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      expect(lagosToday(18, 30, Date.parse("2026-12-31T12:00:00Z"))).toBe(Date.parse("2026-12-31T17:30:00Z"));
      // 00:30 in Lagos is still the day before in UTC.
      expect(lagosToday(1, 0, Date.parse("2026-12-30T23:30:00Z"))).toBe(Date.parse("2026-12-31T00:00:00Z"));
      expect(clock(Date.parse("2026-12-31T17:30:00Z"))).toBe("6:30 PM");
    }
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  it("reads its own commands and leaves the others alone", () => {
    const time = (t: string) => {
      const c = parseAuctionCommand(`auction ${t} My Group`);
      return c?.kind === "schedule" ? [c.hour, c.minute, c.name] : c?.kind;
    };
    for (const t of ["6:30pm", "6.30 PM", "630pm", "18:30", "6:30 p.m."]) expect(time(t)).toEqual([18, 30, "My Group"]);
    expect(time("12am")).toEqual([0, 0, "My Group"]);
    expect(time("12:15pm")).toEqual([12, 15, "My Group"]);
    for (const t of ["6:30", "13:30pm", "6:75pm", "25:00"]) expect(time(t)).toBe("unclear_time");
    for (const t of ["B ABV LOS 20 Dec", "Q ABV LOS 20 Dec", "R 22 Dec", "reset", "retry", "the auction is at 6", "auction is tonight", "auctions 6pm x"]) expect(parseAuctionCommand(t)).toBeNull();
  });
  it("prefers the exact name over longer ones", () => {
    expect(matching(GROUPS, (g) => g.name, " SAMPLE &  tdis ").map((g) => g.id)).toEqual(["a@g.us"]);
  });
});

describe("auction countdown: files and wiring", () => {
  it("has all six stickers, animated and small enough for WhatsApp", () => {
    for (const step of STEPS) {
      const file = readSticker(step, join(__dirname, "..", "assets", "auction-stickers"));
      expect(isAnimatedWebp(file), stickerFile(step)).toBe(true);
      expect(file.length, stickerFile(step)).toBeLessThanOrEqual(500 * 1024);
    }
  });
  it("keeps the schedule on disk", () => {
    const store = fileAuctionStore(join(mkdtempSync(join(tmpdir(), "auction-")), "x", "a.json"));
    expect(store.load().countdowns).toEqual([]);
    store.save({ countdowns: [{ id: "1", group: GROUPS[0]!, closesAt: 5, by: "ada", steps: { 5: "sent" }, tries: {} }], questions: [], notes: ["n"] });
    expect(store.load()).toMatchObject({ countdowns: [{ steps: { 5: "sent" } }], notes: ["n"] });
  });
  it("sends the file unchanged as an animated sticker, unless it is no longer wanted", async () => {
    const relayMessage = vi.fn(async () => "S1");
    const sock = { user: { id: "me" }, waUploadToServer: vi.fn(), relayMessage } as never;
    const file = Buffer.from("webp");
    expect(await sendTimedSticker(sock, "a@g.us", file, () => true)).toBe("S1");
    const [, content] = relayMessage.mock.calls[0] as unknown as [string, { sticker: Buffer; isAnimated: boolean }];
    expect(content.sticker).toBe(file);
    expect(content.isAnimated).toBe(true);
    await expect(sendTimedSticker(sock, "a@g.us", file, () => false)).rejects.toThrow("no longer wanted");
    expect(relayMessage).toHaveBeenCalledTimes(1);
  });
  it("sees a yes before the booking desk does", () => {
    const src = readFileSync(join(__dirname, "whatsapp.ts"), "utf8");
    expect(src.indexOf("auction.take(")).toBeGreaterThan(0);
    expect(src.lastIndexOf("handleIncomingMessage(")).toBeGreaterThan(src.indexOf("auction.take("));
  });
});
