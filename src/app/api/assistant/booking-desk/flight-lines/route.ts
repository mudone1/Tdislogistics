import { flightLinesFromImage } from "@/modules/booking-desk/flightLinesFromImage";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";

export const maxDuration = 60;

// POST { image: data URL } -> { flightRows, flights, prices }: the flight lines
// on the picture an "x decode" replies to, as printed.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { image?: string };
  if (!body.image?.startsWith("data:image/")) return Response.json({ error: "image (data URL) is required" }, { status: 400 });
  try {
    return Response.json(await flightLinesFromImage(body.image));
  } catch (err) {
    console.error("[booking-desk] flight lines read failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
