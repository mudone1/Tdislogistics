import { auctionErrorResponse, requireBidder } from "@/modules/auction/access";
import { setWatching } from "@/modules/auction/bids";

export const dynamic = "force-dynamic";

// POST { lotId, on } — follow a lot (alerts before it closes) or stop.
export async function POST(req: Request) {
  try {
    const bidder = await requireBidder(req);
    const body = (await req.json().catch(() => ({}))) as { lotId?: unknown; on?: unknown };
    await setWatching(String(body.lotId ?? ""), bidder.id, body.on === true);
    return Response.json({ ok: true });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
