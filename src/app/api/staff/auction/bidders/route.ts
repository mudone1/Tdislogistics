import { AuctionError, auctionErrorResponse, cleanPhone, createJoinCode } from "@/modules/auction/access";
import { record } from "@/modules/auction/staff";
import { prisma } from "@/lib/prisma";
import { cleanNamePart, requireStaff, StaffAuthError, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";
const fail = (err: unknown) => (err instanceof StaffAuthError ? staffErrorResponse(err) : auctionErrorResponse(err));

// GET — everyone approved to bid, newest first.
export async function GET(req: Request) {
  try {
    await requireStaff(req);
    const bidders = await prisma.auctionBidder.findMany({ orderBy: { createdAt: "desc" }, include: { _count: { select: { bids: true, sessions: true } } } });
    return Response.json({
      bidders: bidders.map((b) => ({ id: b.id, firstName: b.firstName, lastName: b.lastName, phone: b.phone, status: b.status, approvedBy: b.approvedByName, bids: b._count.bids, joined: b._count.sessions > 0 })),
    });
  } catch (err) {
    return fail(err);
  }
}

// POST { firstName, lastName, phone } — approves a customer and returns their one-time code.
export async function POST(req: Request) {
  try {
    const staff = await requireStaff(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const firstName = cleanNamePart(body.firstName);
    const lastName = cleanNamePart(body.lastName);
    const phone = cleanPhone(body.phone);
    if (!firstName || !lastName) throw new AuctionError(400, "Give their first and last name");
    if (!phone) throw new AuctionError(400, "That phone number doesn't look right");
    if (await prisma.auctionBidder.count({ where: { phone } })) throw new AuctionError(409, "A bidder with this phone number is already on the list");
    const bidder = await prisma.auctionBidder.create({ data: { firstName, lastName, phone, approvedBy: staff.id, approvedByName: `${staff.firstName} ${staff.lastName}`.trim() } });
    await record(staff, "AUCTION_BIDDER_APPROVED", bidder.id);
    return Response.json({ id: bidder.id, ...(await createJoinCode(bidder.id, staff.id)) });
  } catch (err) {
    return fail(err);
  }
}
