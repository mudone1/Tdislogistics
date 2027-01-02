import { auctionErrorResponse, createJoinCode, requireBidder } from "@/modules/auction/access";

export const dynamic = "force-dynamic";

// POST — a ten-minute code for the bidder's own second device. iPhones need
// one: an app on the home screen doesn't share Safari's sign-in.
export async function POST(req: Request) {
  try {
    const bidder = await requireBidder(req);
    return Response.json({ code: (await createJoinCode(bidder.id, "self")).code }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
