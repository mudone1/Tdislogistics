import { auctionErrorResponse, isHttps, leave, requireBidder } from "@/modules/auction/access";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// POST { endpoint? } — signs this device out and stops its alerts.
export async function POST(req: Request) {
  try {
    const bidder = await requireBidder(req);
    const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
    if (typeof endpoint === "string") await prisma.auctionDevice.deleteMany({ where: { endpoint, bidderId: bidder.id } });
    return Response.json({ ok: true }, { headers: { "set-cookie": await leave(req, isHttps(req)) } });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
