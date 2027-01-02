import { auctionErrorResponse, requireBidder } from "@/modules/auction/access";
import { saveDevice, sendTest } from "@/modules/auction/alerts";

export const dynamic = "force-dynamic";

// GET — { key }: the public key a browser subscribes with (null: alerts are off on the server).
export async function GET(req: Request) {
  try {
    await requireBidder(req);
    return Response.json({ key: process.env.VAPID_PRIVATE_KEY ? (process.env.VAPID_PUBLIC_KEY ?? null) : null });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}

// POST { endpoint, keys, settings } — this device gets alerts. { test: true } sends one.
export async function POST(req: Request) {
  try {
    const bidder = await requireBidder(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.test === true) return Response.json({ sent: await sendTest(bidder.id) });
    await saveDevice(bidder.id, body);
    return Response.json({ ok: true });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
