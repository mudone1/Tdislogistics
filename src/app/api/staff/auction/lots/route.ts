import { auctionErrorResponse } from "@/modules/auction/access";
import { record, saveLot } from "@/modules/auction/staff";
import { prisma } from "@/lib/prisma";
import { requireStaff, StaffAuthError, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";
const fail = (err: unknown) => (err instanceof StaffAuthError ? staffErrorResponse(err) : auctionErrorResponse(err));

// GET — every lot with its bids and, for staff only, full names and phones.
export async function GET(req: Request) {
  try {
    await requireStaff(req);
    const lots = await prisma.auctionLot.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { bids: { orderBy: { amount: "desc" }, take: 50, include: { bidder: true } } } });
    return Response.json({
      now: Date.now(),
      lots: lots.map(({ bids, ...l }) => ({
        ...l,
        bids: bids.map((b) => ({ id: b.id, name: `${b.bidder.firstName} ${b.bidder.lastName}`, phone: b.bidder.phone, blocked: b.bidder.status !== "APPROVED", amount: b.amount, at: b.at })),
      })),
    });
  } catch (err) {
    return fail(err);
  }
}

// POST — a new draft. Bidders see nothing until it is published.
export async function POST(req: Request) {
  try {
    const staff = await requireStaff(req);
    const id = await saveLot(null, (await req.json().catch(() => ({}))) as Record<string, unknown>, staff.id);
    await record(staff, "AUCTION_LOT_CREATED", id);
    return Response.json({ id });
  } catch (err) {
    return fail(err);
  }
}
