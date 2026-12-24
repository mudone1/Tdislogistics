import { pictureLinkValid } from "@/modules/staff/apiGuard";
import { secondPicture } from "@/modules/travel-assistant/booking/overland/overlandHelperState";
import { BookingJobRepository } from "@/modules/travel-assistant/storage/BookingJobRepository";

// Serves the confirmation-page PNG for a successful hold. Kept out of the
// poll response so that stays small; the chat renders this via an <img src>.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!pictureLinkValid(id, req.url)) return new Response("This picture link has expired", { status: 403 });
  const job = await BookingJobRepository.findById(id);
  if (!job || !job.screenshot) {
    return new Response("Not found", { status: 404 });
  }

  const part2 = new URL(req.url).searchParams.get("part") === "2" ? await secondPicture(id) : null;
  if (new URL(req.url).searchParams.get("part") === "2" && !part2) return new Response("Not found", { status: 404 });
  // Prisma Bytes come back as a Buffer/Uint8Array; hand it to Response as-is.
  const bytes = new Uint8Array(part2 ?? job.screenshot);
  return new Response(bytes, {
    status: 200,
    headers: {
      "content-type": "image/png",
      "cache-control": "private, max-age=3600",
      "content-disposition": `inline; filename="hold-${job.id}.png"`,
    },
  });
}
