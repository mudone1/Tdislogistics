import { guarded, pictureLink } from "@/modules/staff/apiGuard";
import { NextResponse } from "next/server";
import { BookingJobRepository } from "@/modules/travel-assistant/storage/BookingJobRepository";
import { bookingErrorMessage } from "@/modules/travel-assistant/booking/bookingErrorMessages";
import { HELPER_LOST_MS, helperSilentFor, lostHelperReason, readJobState } from "@/modules/travel-assistant/booking/overland/overlandHelperState";
import { OVERLAND_STATUS, overlandStatus } from "@/modules/travel-assistant/booking/overland/overlandStatus";
import { openOf, readVerifications, type VerificationRequest } from "@/modules/travel-assistant/booking/overland/overlandVerification";
import { prisma } from "@/lib/prisma";
import { timeLimitIsClose, timeLimitLabel } from "@/modules/booking-desk/holdTimeLimit";

// Rough, single-passenger average — used only to give a queued user a
// ballpark wait, not a precise ETA. Matches the confirmation-page timeout
// scaling in VarsBookOnHold.ts (30-150s depending on party size), so this
// deliberately sits in the middle of that range rather than at either end.
const AVERAGE_BOOKING_DURATION_SECONDS = 90;

// Poll endpoint for a Book-on-Hold job. Returns lightweight status +
// result metadata only — the screenshot bytes are served separately from
// /[id]/screenshot so a poll response stays small. The chat polls this
// until status is terminal (SUCCESS | FAILED).
async function handleGET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let job = await BookingJobRepository.findById(id);
  if (!job) {
    return NextResponse.json({ error: `No booking job ${id}` }, { status: 404 });
  }

  // Overland: is its security check waiting for a person, and is the booking
  // computer still there?
  let check: VerificationRequest | null = null;
  let worker: Parameters<typeof overlandStatus>[1];
  if (job.airline === "OVERLAND" && (job.status === "PENDING" || job.status === "RUNNING")) {
    const state = await readJobState(job.id);
    worker = state.status;
    if (job.status === "RUNNING") check = openOf(await readVerifications(job.id));
    if ((await helperSilentFor()) > HELPER_LOST_MS) {
      const lost = await prisma.bookingJob.updateMany({
        where: { id: job.id, status: job.status },
        data: { status: "FAILED", errorCategory: "UNKNOWN", errorMessage: lostHelperReason(state), finishedAt: new Date() },
      });
      if (lost.count) {
        job = (await BookingJobRepository.findById(id)) ?? job;
        check = null;
      }
    }
  }

  return NextResponse.json({
    jobId: job.id,
    status: job.status,
    ...(job.airline === "OVERLAND" ? { bookingStatus: OVERLAND_STATUS[overlandStatus(job.status, worker, check)] } : {}),
    ...(check ? { securityCheck: { since: check.openedAt, code: check.code, worker: check.worker, handler: check.assigned?.name ?? null } } : {}),
    airline: job.airline,
    route: {
      origin: job.origin,
      destination: job.destination,
      departureDate: job.departureDate,
      returnDate: job.returnDate,
      departureTime: job.preferredDepartureTime,
      returnTime: job.preferredReturnTime,
    },
    passenger: { title: job.title, firstName: job.firstName, lastName: job.lastName },
    // Additional passengers beyond the lead one, if this was a
    // multi-passenger hold — same shape as what was stored at creation time.
    additionalPassengers: job.additionalPassengers ?? null,
    // Worker-pool progress — see BookingStage in schema.prisma. stage is
    // QUEUED (with queuePosition set) while waiting on a free account, then
    // one of the automation milestones once a worker picks it up; both are
    // null before either has happened yet, or once the job is terminal.
    stage: job.stage,
    queuePosition: job.queuePosition,
    estimatedWaitSeconds: job.queuePosition != null ? job.queuePosition * AVERAGE_BOOKING_DURATION_SECONDS : null,
    ...(job.status === "SUCCESS" && {
      result: {
        pnr: job.pnr,
        holdExpiresAt: job.holdExpiresAt,
        // The ticket time limit is very close (ValueJet's plain 8X, or any
        // airline's within 30 minutes): the desk sends a warning after the
        // screenshot (TDIS, 2026-12-21).
        shortHold: timeLimitIsClose(job.holdExpiresAt),
        // For the group, with the hold picture (TDIS, 2026-12-25).
        timeLimit: timeLimitLabel(job.holdExpiresAt),
        totalPayable: job.totalPayable != null ? Number(job.totalPayable) : null,
        currency: job.currency,
        hasScreenshot: job.screenshot != null,
        screenshotUrl: job.screenshot != null ? pictureLink(job.id) : null,
        // Overland: the passengers, on a picture of their own.
        ...(job.airline === "OVERLAND" ? { screenshot2Url: pictureLink(job.id, { part: 2 }) } : {}),
      },
    }),
    ...(job.status === "FAILED" && {
      error: {
        category: job.errorCategory,
        message: bookingErrorMessage(job.errorCategory),
        // Raw reason for staff to relay to Muhammed (product direction: staff
        // chat surfaces the real cause, unlike a customer-facing bot).
        detail: job.errorMessage,
      },
    }),
    // Best-effort user cancel — see BookingJobRepository.markCancelled vs.
    // recordCancelledButCompleted. job.pnr is set ONLY in the rare edge
    // case where the automation had already placed a real hold on the
    // airline's own portal before the cancellation was noticed — surfaced
    // here (never silently dropped) so staff can see it needs manual review.
    ...(job.status === "CANCELLED" && {
      cancelled: {
        pnr: job.pnr,
        needsManualReview: job.pnr != null,
        detail: job.errorMessage,
      },
    }),
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    durationMs: job.durationMs,
  });
}

export const GET = guarded("staffOrBot", handleGET);
