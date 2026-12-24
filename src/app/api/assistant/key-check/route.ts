import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The WhatsApp service asks this at startup whether its internal key is the
// website's, and logs the answer.
export async function GET(req: Request) {
  return bookingDeskAuthorized(req) ? Response.json({ ok: true }) : unauthorized();
}
