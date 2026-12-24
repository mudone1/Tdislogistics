import type { BookingStageName } from "./vars-platform/VarsBookOnHold";

export interface HoldGateJobs {
  /** Moves a RUNNING job to this step; false when it isn't running any more. */
  advance(id: string, stage: BookingStageName): Promise<boolean>;
  isCancelled(id: string): Promise<boolean>;
}

/**
 * Decides, at each step of a booking, whether it was cancelled ("C" replying
 * to the B, TDIS 2026-12-24). The step and the cancel are both one guarded
 * update on the same row, so only one can win: either the cancel comes first
 * and nothing is sent to the airline, or CREATING_HOLD comes first and the
 * cancel is refused (BookingJobRepository.cancelBeforeHold).
 */
export function createHoldGate(jobId: string, jobs: HoldGateJobs) {
  let step: BookingStageName | null = null;
  let committed = false; // the hold is being created: past cancelling
  const tryStep = async (s: BookingStageName) => {
    if (await jobs.advance(jobId, s)) {
      if (s === "CREATING_HOLD") committed = true;
      return false;
    }
    return jobs.isCancelled(jobId);
  };
  return {
    onStage: (s: BookingStageName) => void (step = s),
    isCancelled: async (): Promise<boolean> => {
      if (committed) return false;
      const s = step;
      try {
        return s ? await tryStep(s) : await jobs.isCancelled(jobId);
      } catch {
        // A database hiccup never stops a booking; asked once more.
        return (s ? tryStep(s) : jobs.isCancelled(jobId)).catch(() => false);
      }
    },
  };
}
