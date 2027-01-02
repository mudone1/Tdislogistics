import { after } from "next/server";
import { auctionErrorResponse, requireBidder } from "@/modules/auction/access";
import { alertOutbid } from "@/modules/auction/alerts";
import { acceptBid, roomFor } from "@/modules/auction/bids";

export const dynamic = "force-dynamic";

// POST { lotId, amount } — places a bid and returns the room with it in.
export async function POST(req: Request) {
  try {
    const bidder = await requireBidder(req);
    const body = (await req.json().catch(() => ({}))) as { lotId?: unknown; amount?: unknown };
    const lotId = String(body.lotId ?? "");
    const { previous } = await acceptBid(lotId, bidder.id, body.amount);
    if (previous && previous !== bidder.id) after(() => alertOutbid(lotId, previous).catch((err) => console.error("[auction] outbid alert failed:", err)));
    return Response.json({ me: bidder.name, ...(await roomFor(bidder.id)) }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
