import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { passengerNamesFromImage } from "@/modules/booking-desk/passengerNamesFromImage";

export const maxDuration = 60;

// POST { image: data URL } -> { names: ["Mr John OKAFOR", ...] }: the
// passengers on a ticket / itinerary / ID card picture a "B ..." replies to.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { image?: string };
  if (!body.image?.startsWith("data:image/")) return Response.json({ error: "image (data URL) is required" }, { status: 400 });
  try {
    return Response.json({ names: await passengerNamesFromImage(body.image) });
  } catch (err) {
    console.error("[booking-desk] names read failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
