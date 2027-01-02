import { AuctionError, auctionErrorResponse, createJoinCode, setBlocked } from "@/modules/auction/access";
import { record } from "@/modules/auction/staff";
import { prisma } from "@/lib/prisma";
import { requireStaff, StaffAuthError, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// PATCH { action: "code" | "block" | "unblock" }
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const staff = await requireStaff(req);
    const { id } = await params;
    const { action } = (await req.json().catch(() => ({}))) as { action?: string };
    const bidder = await prisma.auctionBidder.findUnique({ where: { id } });
    if (!bidder) throw new AuctionError(404, "No such bidder");
    if (action === "code") {
      if (bidder.status !== "APPROVED") throw new AuctionError(409, "Unblock them first");
      await record(staff, "AUCTION_CODE_CREATED", id);
      return Response.json(await createJoinCode(id, staff.id));
    }
    if (action !== "block" && action !== "unblock") throw new AuctionError(400, "Unknown action");
    await setBlocked(id, action === "block");
    await record(staff, action === "block" ? "AUCTION_BIDDER_BLOCKED" : "AUCTION_BIDDER_UNBLOCKED", id);
    return Response.json({ ok: true });
  } catch (err) {
    return err instanceof StaffAuthError ? staffErrorResponse(err) : auctionErrorResponse(err);
  }
}
