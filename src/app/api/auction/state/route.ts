import { after } from "next/server";
import { auctionErrorResponse, requireBidder } from "@/modules/auction/access";
import { lookForDueAlerts } from "@/modules/auction/alerts";
import { roomFor } from "@/modules/auction/bids";

export const dynamic = "force-dynamic";

// GET — the room as this bidder sees it. Open pages ask every second or two.
export async function GET(req: Request) {
  try {
    const bidder = await requireBidder(req);
    after(lookForDueAlerts);
    return Response.json({ me: bidder.name, ...(await roomFor(bidder.id)) }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
