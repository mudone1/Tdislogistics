import { prisma } from "@/lib/prisma";
import { timeLimitAt } from "./holdTimeLimit";
import { rebookAnswer, type RebookAnswer } from "./rebook";

// A rebook that never finished stops blocking another one after this.
const RUNNING_MS = 20 * 60_000;

/** The bot's latest booking with this PNR, and whether it can be booked again. */
export async function findRebook(pnrRaw: string, now = new Date()): Promise<RebookAnswer> {
  const pnr = pnrRaw.trim().toUpperCase();
  const job = await prisma.bookingJob.findFirst({ where: { pnr, status: "SUCCESS" }, orderBy: { createdAt: "desc" }, omit: { screenshot: true, pdf: true } });
  // Asked twice, or rebooked already on a new PNR that is still valid: never two bookings for one trip.
  const again = await prisma.bookingJob.findMany({
    where: { legs: { array_contains: [{ rebookOf: pnr }] }, status: { in: ["PENDING", "RUNNING", "SUCCESS"] }, createdAt: { gt: job?.createdAt ?? new Date(now.getTime() - 14 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    select: { status: true, ticketStatus: true, holdExpiresAt: true, createdAt: true },
  });
  if (again.some((j) => j.status !== "SUCCESS" && now.getTime() - j.createdAt.getTime() < RUNNING_MS)) return { status: "no", reason: "running" };
  const done = again.filter((j) => j.status === "SUCCESS");
  if (done.some((j) => j.ticketStatus === "ISSUED")) return { status: "no", reason: "issued" };
  const valid = done.find((j) => (timeLimitAt(j.holdExpiresAt)?.getTime() ?? 0) > now.getTime());
  if (valid) return { status: "valid", until: valid.holdExpiresAt! };
  // Not the bot's own: the desk reads the PNR itself (rebookByHand.ts).
  return job ? rebookAnswer(job, now) : { status: "no", reason: "not_found" };
}
