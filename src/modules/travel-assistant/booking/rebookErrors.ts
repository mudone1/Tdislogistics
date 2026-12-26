/**
 * Why an expired booking wasn't rebooked, told to the group rather than the
 * control room. Carried in the job's error message, like SeatsShortError.
 * `until`: a ticket that is still valid, till when (a holdExpiresAt value).
 */
export type RebookStop = "on_hold" | "issued";

export class RebookStopError extends Error {
  constructor(readonly why: RebookStop, detail: string, readonly until: string | null = null) {
    super(`REBOOK_STOP:${why}:[${until ?? ""}] — ${detail}`);
    this.name = "RebookStopError";
  }
}

export function readRebookStop(message: string | null | undefined): { why: RebookStop; until: string | null } | null {
  const m = /REBOOK_STOP:(on_hold|issued):\[([^\]]*)\]/.exec(message ?? "");
  return m ? { why: m[1] as RebookStop, until: m[2] || null } : null;
}
