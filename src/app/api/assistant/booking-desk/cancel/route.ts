import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { BookingJobRepository } from "@/modules/travel-assistant/storage/BookingJobRepository";

export const dynamic = "force-dynamic";

// POST { jobId } — "C" replying to a B: stops the booking when the airline
// hasn't been asked for it yet. { cancelled: false }: too late, it goes on as usual.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const { jobId } = (await req.json().catch(() => ({}))) as { jobId?: unknown };
  if (typeof jobId !== "string" || !jobId) return Response.json({ error: "jobId is required" }, { status: 400 });
  return Response.json({ cancelled: await BookingJobRepository.cancelBeforeHold(jobId) });
}
