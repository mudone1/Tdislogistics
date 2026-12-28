// A ticket with no adult on it: the first passenger is a child (TDIS, 2026-12-28:
// "a child can be booked alone, only infants can't"; the staff send the SSR).
// The job has no column for the first passenger's type, so it rides on the
// first journey entry, as Overland's lead birth date does.

/** The sites that take a booking with no adult. United, Enugu, Rano and XeJet start at 1 adult; Overland isn't known to. */
export const CHILD_ALONE_AIRLINES: ReadonlySet<string> = new Set(["AIRPEACE", "ARIK", "AERO", "IBOM", "VALUEJET"]);

export interface LeadChild {
  type: "CHILD";
  dateOfBirth: string;
}

export function withLeadChild<T extends object>(legs: T[], dateOfBirth: string): (T & { leadType?: "CHILD"; leadDateOfBirth?: string })[] {
  return legs.map((l, i) => (i === 0 ? { ...l, leadType: "CHILD" as const, leadDateOfBirth: dateOfBirth } : l));
}

export function leadChildOf(legs: unknown): LeadChild | null {
  const l = Array.isArray(legs) ? (legs[0] as { leadType?: unknown; leadDateOfBirth?: unknown } | null) : null;
  return l?.leadType === "CHILD" && typeof l.leadDateOfBirth === "string" ? { type: "CHILD", dateOfBirth: l.leadDateOfBirth } : null;
}
