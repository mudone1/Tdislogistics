import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";

// Real bids against a real Postgres. Skipped unless AUCTION_TEST_DATABASE_URL
// names an empty local database with the migrations applied; it deletes what
// it finds there, so it refuses any other host.
const url = process.env.AUCTION_TEST_DATABASE_URL;
if (url && !/^postgresql:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("AUCTION_TEST_DATABASE_URL must be a local database");
if (url) process.env.DATABASE_URL = url;
process.env.VAPID_PUBLIC_KEY = "test";
process.env.VAPID_PRIVATE_KEY = "test";

const mockSent: { title: string; body: string; to: string }[] = [];
jest.mock("web-push", () => ({ __esModule: true, default: { setVapidDetails: () => {}, sendNotification: async (s: { endpoint: string }, p: string) => void mockSent.push({ ...JSON.parse(p), to: s.endpoint.split("/").pop() }) } }));

import { prisma } from "../../airline-connectors/storage/prismaClient";
import { createJoinCode, joinWithCode, requireBidder, setBlocked } from "../access";
import { alertOutbid, sendDueAlerts } from "../alerts";
import { acceptBid, clearRoom, roomFor, setWatching } from "../bids";
import { cancelLot, publishLot, saveLot } from "../staff";

const people = ["ade", "bola", "chi", "dan"];
const newLot = (over: object = {}) =>
  prisma.auctionLot.create({ data: { title: "Case", summary: "", facts: [], category: "Travel", start: 1000, step: 100, opensAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 600_000), status: "PUBLISHED", createdBy: "t", ...over } });
const outcome = (jobs: Promise<unknown>[]) => Promise.allSettled(jobs).then((r) => ({ ok: r.filter((x) => x.status === "fulfilled").length, no: r.filter((x) => x.status === "rejected").length }));
const asBidder = (cookie: string) => requireBidder(new Request("http://x.test/", { headers: { cookie: cookie.split(";")[0] } }));

(url ? describe : describe.skip)("bidding on a real database", () => {
  const clean = async () => {
    await prisma.auctionBid.deleteMany();
    await prisma.auctionLot.deleteMany();
    await prisma.auctionBidder.deleteMany();
    await prisma.auctionAlert.deleteMany();
  };
  beforeAll(async () => { jest.spyOn(console, "warn").mockImplementation(() => {}); });
  beforeEach(async () => {
    await clean();
    mockSent.length = 0;
    clearRoom();
    await prisma.auctionBidder.createMany({ data: people.map((p, i) => ({ id: p, firstName: p, lastName: "x", phone: `+23480000000${i}`, approvedBy: "t", approvedByName: "T" })) });
    await prisma.auctionDevice.createMany({ data: people.map((p) => ({ endpoint: `https://fcm.googleapis.com/${p}`, p256dh: "k", auth: "a", bidderId: p })) });
  });
  afterAll(async () => { if (url) await clean(); await prisma.$disconnect(); });

  it("of many equal bids at the same instant, exactly one is taken", async () => {
    const lot = await newLot();
    expect(await outcome(Array.from({ length: 24 }, (_, i) => acceptBid(lot.id, people[i % 4], 1000)))).toEqual({ ok: 1, no: 23 });
    expect(await prisma.auctionBid.count()).toBe(1);
  });

  it("a storm of bids leaves prices rising and the lot matching its last bid", async () => {
    const lot = await newLot();
    await outcome(Array.from({ length: 60 }, (_, i) => acceptBid(lot.id, people[i % 4], 1000 + 100 * (i % 15))));
    const bids = await prisma.auctionBid.findMany({ where: { lotId: lot.id }, orderBy: { at: "asc" } });
    const now = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lot.id } });
    bids.slice(1).forEach((b, i) => { expect(b.amount).toBeGreaterThan(bids[i].amount); expect(b.bidderId).not.toBe(bids[i].bidderId); });
    expect(now).toMatchObject({ topAmount: bids.at(-1)!.amount, topBidderId: bids.at(-1)!.bidderId, bidCount: bids.length });
  });

  it("refuses low, off-step, far too high, late, early, draft and leader's own bids", async () => {
    const lot = await newLot();
    for (const bad of [999, 1050, 1000 + 100 * 21, 0, -5, 1.5, NaN, "1000", 3_000_000_000]) await expect(acceptBid(lot.id, "ade", bad)).rejects.toThrow();
    await acceptBid(lot.id, "ade", 1000);
    await expect(acceptBid(lot.id, "ade", 1100)).rejects.toThrow("already hold");
    for (const over of [{ endsAt: new Date(Date.now() - 1) }, { opensAt: new Date(Date.now() + 60_000) }, { status: "DRAFT" }, { status: "CANCELLED" }]) await expect(acceptBid((await newLot(over)).id, "ade", 1000)).rejects.toThrow();
  });

  it("bids around the closing instant: none are dated after it", async () => {
    const endsAt = new Date(Date.now() + 700);
    const lot = await newLot({ endsAt });
    let amount = 1000;
    const until = Date.now() + 1300;
    while (Date.now() < until) { await acceptBid(lot.id, people[(amount / 100) % 2], amount).then(() => { amount += 100; }, () => {}); }
    const bids = await prisma.auctionBid.findMany({ where: { lotId: lot.id } });
    expect(bids.length).toBeGreaterThan(3);
    expect(bids.filter((b) => b.at > new Date(+endsAt + 5))).toEqual([]);
  });

  it("a code works once, and blocking ends everything", async () => {
    const { code } = await createJoinCode("ade", "staff1");
    const tries = await Promise.allSettled(Array.from({ length: 6 }, () => joinWithCode(code.toLowerCase(), true)));
    const cookies = tries.flatMap((t) => (t.status === "fulfilled" ? [t.value] : []));
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/HttpOnly; SameSite=Lax; .*Secure/);
    expect((await asBidder(cookies[0])).id).toBe("ade");
    const waiting = (await createJoinCode("ade", "staff1")).code;
    await setBlocked("ade", true);
    await expect(asBidder(cookies[0])).rejects.toThrow();
    await expect(joinWithCode(waiting, true)).rejects.toThrow();
    await expect(acceptBid((await newLot()).id, "ade", 1000)).rejects.toThrow("can't bid");
    await setBlocked("ade", false);
    await expect(asBidder(cookies[0])).rejects.toThrow(); // needs a new code
  });

  it("an old code stops working when a new one is made", async () => {
    const first = (await createJoinCode("ade", "staff1")).code;
    await createJoinCode("ade", "staff1");
    await expect(joinWithCode(first, true)).rejects.toThrow();
  });

  it("the room shows each bidder their own view, with no phones or full names", async () => {
    const lot = await newLot();
    await acceptBid(lot.id, "ade", 1000);
    clearRoom();
    const [ade, bola] = [await roomFor("ade"), await roomFor("bola")];
    expect(ade.lots[0]).toMatchObject({ joined: true, closed: false, bids: [{ who: "You", amount: 1000 }] });
    expect(bola.lots[0]).toMatchObject({ joined: false, bids: [{ who: "ade X." }] });
    expect(JSON.stringify(bola)).not.toMatch(/\+234|bidderId/);
  });

  it("closing alerts go once to followers, even when two services look together", async () => {
    const lot = await newLot({ endsAt: new Date(Date.now() + 50_000) });
    await acceptBid(lot.id, "ade", 1000);
    await setWatching(lot.id, "bola", true);
    await Promise.all([sendDueAlerts(), sendDueAlerts(), sendDueAlerts()]);
    expect(mockSent.map((m) => m.to).sort()).toEqual(["ade", "bola"]);
    expect(mockSent.find((m) => m.to === "ade")!.body).toContain("You hold the key at ₦1,000");
    expect(mockSent[0].title).toMatch(/^1 minute left/);
    mockSent.length = 0;
    await sendDueAlerts(Date.now() + 53_000);
    await sendDueAlerts(Date.now() + 60_000);
    expect(mockSent.map((m) => `${m.to} ${m.title}`).sort()).toEqual(["ade You won: Case", "bola Closed: Case"]);
  });

  it("the outbid person is told, unless they turned it off", async () => {
    const lot = await newLot();
    await acceptBid(lot.id, "ade", 1000);
    const { previous } = await acceptBid(lot.id, "bola", 1100);
    expect(previous).toBe("ade");
    await alertOutbid(lot.id, previous!);
    expect(mockSent).toMatchObject([{ to: "ade", title: "bola X. took the key from you" }]);
    await prisma.auctionDevice.updateMany({ data: { outbid: false } });
    await alertOutbid(lot.id, "ade");
    expect(mockSent).toHaveLength(1);
  });

  it("staff can't change a lot under a bid, or cancel a finished one", async () => {
    const body = { title: "Case", category: "Travel", start: 1000, step: 100, opensAt: new Date(Date.now() - 1000).toISOString(), endsAt: new Date(Date.now() + 600_000).toISOString(), photo: "data:image/jpeg;base64," + Buffer.from("ffd8ffe000104a46494600ff", "hex").toString("base64") };
    const id = await saveLot(null, { ...body, photo: undefined }, "t");
    await expect(publishLot(id)).rejects.toThrow("picture");
    await saveLot(id, body, "t");
    await publishLot(id);
    await saveLot(id, { ...body, start: 2000 }, "t");
    await acceptBid(id, "ade", 2000);
    await expect(saveLot(id, body, "t")).rejects.toThrow("can't be changed");
    await prisma.auctionLot.update({ where: { id }, data: { endsAt: new Date(Date.now() - 1) } });
    await expect(cancelLot(id)).rejects.toThrow("already ended");
  });
});
