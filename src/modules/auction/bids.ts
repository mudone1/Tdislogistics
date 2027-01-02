import { randomUUID } from "node:crypto";
import { prisma } from "../airline-connectors/storage/prismaClient";
import { MAX_RAISES, YOU, naira, type Lot } from "./engine";
import { AuctionError, shownName } from "./access";

/**
 * Accepts a bid or refuses it, in one database statement on the database's
 * clock. Bids for the same lot queue on its row: the second of two equal bids
 * is judged against the first, and one that arrives after closing is refused.
 * Returns whoever held the highest bid before.
 */
export async function acceptBid(lotId: string, bidderId: string, amount: unknown): Promise<{ previous: string | null }> {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0 || amount > 2_000_000_000) throw new AuctionError(400, "That isn't a valid bid");
  const placed = await prisma.$queryRaw<{ id: string }[]>`
    WITH won AS (
      UPDATE auction_lots SET "topAmount" = ${amount}::int, "topBidderId" = ${bidderId}, "bidCount" = "bidCount" + 1
      WHERE id = ${lotId} AND status = 'PUBLISHED'
        AND "opensAt" <= (clock_timestamp() AT TIME ZONE 'UTC') AND "endsAt" > (clock_timestamp() AT TIME ZONE 'UTC')
        AND "topBidderId" IS DISTINCT FROM ${bidderId}
        AND ${amount}::int >= COALESCE("topAmount" + step, start)
        AND ${amount}::bigint <= COALESCE("topAmount"::bigint + step, start) + step::bigint * ${MAX_RAISES}::int
        AND (${amount}::int - start) % step = 0
        AND EXISTS (SELECT 1 FROM auction_bidders b WHERE b.id = ${bidderId} AND b.status = 'APPROVED')
      RETURNING id
    )
    INSERT INTO auction_bids (id, "lotId", "bidderId", amount, at)
    SELECT ${randomUUID()}, won.id, ${bidderId}, ${amount}::int, (clock_timestamp() AT TIME ZONE 'UTC') FROM won
    RETURNING id`;
  if (!placed.length) throw await whyRefused(lotId, bidderId, amount);
  clearRoom();
  const before = await prisma.auctionBid.findFirst({ where: { lotId, amount: { lt: amount } }, orderBy: { amount: "desc" }, select: { bidderId: true } });
  return { previous: before?.bidderId ?? null };
}

async function whyRefused(lotId: string, bidderId: string, amount: number): Promise<AuctionError> {
  const [lot, bidder] = await Promise.all([prisma.auctionLot.findUnique({ where: { id: lotId } }), prisma.auctionBidder.findUnique({ where: { id: bidderId } })]);
  const now = new Date();
  if (bidder?.status !== "APPROVED") return new AuctionError(403, "Your account can't bid. Contact TDIS.");
  if (!lot || lot.status !== "PUBLISHED") return new AuctionError(404, "This auction isn't running.");
  if (now >= lot.endsAt) return new AuctionError(409, "This auction has closed.");
  if (now < lot.opensAt) return new AuctionError(409, "Bidding hasn't opened yet.");
  if (lot.topBidderId === bidderId) return new AuctionError(409, "You already hold the highest bid.");
  const floor = lot.topAmount === null ? lot.start : lot.topAmount + lot.step;
  if (amount < floor) return new AuctionError(409, `Someone bid first. The next bid is ${naira(floor)}.`);
  return new AuctionError(400, `Bids go up in steps of ${naira(lot.step)}, at most ${MAX_RAISES} steps at a time.`);
}

/* ---------- What everyone in the room sees ---------- */

// Every bidder's page asks for this every second or two. One copy is shared
// for a moment, so a full room costs the database no more than one person.
const SHARE_MS = 700;
const SETTLE_MS = 1500; // a bid accepted in the last instant is certainly visible by then
type Room = Awaited<ReturnType<typeof loadRoom>>;
let shared: { at: number; room: Promise<Room> } | undefined;
export const clearRoom = () => { shared = undefined; };

function room(): Promise<Room> {
  if (!shared || Date.now() - shared.at > SHARE_MS) {
    const mine = { at: Date.now(), room: loadRoom() };
    shared = mine;
    mine.room.catch(() => { if (shared === mine) shared = undefined; });
  }
  return shared.room;
}

async function loadRoom() {
  const loadedAt = Date.now();
  const lots = await prisma.auctionLot.findMany({
    where: { status: "PUBLISHED", endsAt: { gt: new Date(loadedAt - 30 * 86_400_000) } },
    orderBy: { endsAt: "desc" },
    take: 100,
    include: {
      bids: { orderBy: { amount: "desc" }, take: 8, include: { bidder: { select: { firstName: true, lastName: true } } } },
      watches: { select: { bidderId: true } },
    },
  });
  const joined = await prisma.auctionBid.groupBy({ by: ["lotId", "bidderId"], where: { lotId: { in: lots.map((l) => l.id) } } });
  return { loadedAt, lots, joined: new Set(joined.map((j) => `${j.lotId}:${j.bidderId}`)) };
}

export const TINTS: Record<string, string> = { Home: "#CDEBE3", Fashion: "#F7D3DF", Travel: "#CFE6FA", Vehicles: "#F9CFC8", Gadgets: "#D8D5F7", Other: "#FFE3A6" };

export async function roomFor(bidderId: string): Promise<{ now: number; lots: Lot[] }> {
  const { loadedAt, lots, joined } = await room();
  return {
    now: Date.now(),
    lots: lots.map((l) => ({
      id: l.id, number: l.number, title: l.title, summary: l.summary, facts: l.facts as [string, string][], category: l.category as Lot["category"],
      photo: l.photoId ? `/api/auction/photo/${l.photoId}` : undefined, tint: TINTS[l.category] ?? TINTS.Other,
      start: l.start, step: l.step, opensAt: l.opensAt.getTime(), endsAt: l.endsAt.getTime(),
      bids: [...l.bids].reverse().map((b) => ({ who: b.bidderId === bidderId ? YOU : shownName(b.bidder), amount: b.amount, at: b.at.getTime() })),
      bidCount: l.bidCount, joined: joined.has(`${l.id}:${bidderId}`), watching: l.watches.some((w) => w.bidderId === bidderId),
      closed: loadedAt >= l.endsAt.getTime() + SETTLE_MS, seen: false,
    })),
  };
}

export async function setWatching(lotId: string, bidderId: string, on: boolean) {
  if (on) {
    if (!(await prisma.auctionLot.count({ where: { id: lotId, status: "PUBLISHED" } }))) throw new AuctionError(404, "This auction isn't running.");
    await prisma.auctionWatch.upsert({ where: { lotId_bidderId: { lotId, bidderId } }, update: {}, create: { lotId, bidderId } });
  } else await prisma.auctionWatch.deleteMany({ where: { lotId, bidderId } });
  clearRoom();
}

