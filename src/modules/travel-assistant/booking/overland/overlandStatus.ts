import type { VerificationRequest } from "./overlandVerification";

// What staff see of an Overland booking (TDIS, 2026-12-24).
export const OVERLAND_STATUS = {
  processing: "Processing",
  verification_required: "Verification required",
  awaiting_staff: "Awaiting staff",
  verification_completed: "Verification completed",
  resuming: "Resuming booking",
  held: "Booking held",
  failed: "Booking failed",
} as const;
export type OverlandStatus = keyof typeof OVERLAND_STATUS;
/** The part the helper writes; the rest follows from the job and the verification record. */
export type WorkerStatus = "processing" | "verification_completed" | "resuming";

/**
 * Verification required: the check is up and nobody has it yet.
 * Awaiting staff: a named person has taken it.
 */
export function overlandStatus(jobStatus: string, worker: WorkerStatus | undefined, check: Pick<VerificationRequest, "assigned"> | null): OverlandStatus {
  if (jobStatus === "SUCCESS") return "held";
  if (jobStatus === "FAILED" || jobStatus === "CANCELLED") return "failed";
  if (check) return check.assigned ? "awaiting_staff" : "verification_required";
  return worker ?? "processing";
}
