import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { findRebook } from "@/modules/booking-desk/rebookLookup";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

// GET ?pnr= — "rebook" in a group: the bot's saved booking, ready to book
// again, or why it can't be (see rebook.ts). Changes nothing.
export async function GET(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const pnr = new URL(req.url).searchParams.get("pnr") ?? "";
  if (!/^[A-Za-z0-9]{5,8}$/.test(pnr)) return Response.json({ error: "pnr is required" }, { status: 400 });
  return Response.json(await findRebook(pnr));
}
