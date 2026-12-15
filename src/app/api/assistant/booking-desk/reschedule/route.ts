import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { parseRescheduleText } from "@/modules/booking-desk/rescheduleRequest";

export const dynamic = "force-dynamic";

// POST { text } — the "R ..." text read into { origin, destination, date,
// time, leg }, without the AI ("tomorrow" becomes the real date). 422 with
// the reason when there's no date.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // earlier: the ask of the "R ..." this one corrects (its details are kept unless replaced)
  const body = (await req.json().catch(() => ({}))) as { text?: string; earlier?: Parameters<typeof parseRescheduleText>[1] };
  if (!body.text?.trim()) return Response.json({ error: "text is required" }, { status: 400 });
  try {
    return Response.json(parseRescheduleText(body.text, body.earlier ?? null));
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 422 });
  }
}
