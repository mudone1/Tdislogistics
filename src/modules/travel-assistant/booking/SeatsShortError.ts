// Not enough seats on a fare for everyone on the booking. Thrown by an
// airline's booking automation BEFORE anything is held, so the booking desk
// can decide what to do (rules from the TDIS team, 2026-12-12):
//
//   split: the cheapest fare in the asked cabin has fewer seats than
//          passengers, but the cabin as a whole has enough. Book `count`
//          passengers on the cheapest fare first, then the rest (which will
//          land on the next fare up).
//   cabin: the asked cabin (economy by default) doesn't have enough seats in
//          total. Book nothing; ask the customer to readjust (how many on
//          economy, how many on premium/business).
//
// It travels from connector-service to the desk inside the job's error
// message, so it's encoded as a marker there.

export type SeatsShortKind = "split" | "cabin";
export type CabinName = "ECONOMY" | "PREMIUM" | "BUSINESS";

export class SeatsShortError extends Error {
  constructor(
    readonly kind: SeatsShortKind,
    readonly count: number, // split: seats on the cheapest fare; cabin: seats in the whole cabin
    readonly cabin: CabinName
  ) {
    super(`SEATS_SHORT:${kind}:${count}:${cabin} — ${kind === "split" ? `only ${count} on the cheapest ${cabin.toLowerCase()} fare` : `only ${count} seat(s) in ${cabin.toLowerCase()}`}`);
    this.name = "SeatsShortError";
  }
}

export function readSeatsShort(message: string | null | undefined): { kind: SeatsShortKind; count: number; cabin: CabinName } | null {
  const m = /SEATS_SHORT:(split|cabin):(\d+):(ECONOMY|PREMIUM|BUSINESS)/.exec(message ?? "");
  return m ? { kind: m[1] as SeatsShortKind, count: Number(m[2]), cabin: m[3] as CabinName } : null;
}

/**
 * The decision for one flight, from its fares in the asked cabin.
 * `fares`: cheapest first, each with the seats left (null = not shown, taken as enough).
 * `adults`: given by a site that can't book a child without an adult. With only
 * one adult the party isn't split there (TDIS, 2026-12-28): everyone goes on the
 * cheapest fare with a seat for all of them.
 */
export function seatPlan(fares: { seats: number | null }[], needed: number, adults = Infinity): { kind: "ok"; index: number } | { kind: "split"; count: number } | { kind: "cabin"; count: number } {
  const open = fares.map((f, index) => ({ ...f, index })).filter((f) => f.seats == null || f.seats > 0);
  if (open.length === 0) return { kind: "cabin", count: 0 };
  const cheapest = open[0];
  if (cheapest.seats == null || cheapest.seats >= needed) return { kind: "ok", index: cheapest.index };
  if (adults <= 1) {
    const together = open.find((f) => f.seats == null || f.seats >= needed);
    return together ? { kind: "ok", index: together.index } : { kind: "cabin", count: Math.max(...open.map((f) => f.seats ?? 0)) };
  }
  const total = open.reduce((n, f) => n + (f.seats ?? Infinity), 0);
  if (total >= needed) return { kind: "split", count: cheapest.seats };
  return { kind: "cabin", count: total };
}

/** Several flights (a round trip): book nothing if any leg's cabin is short; split by the smallest count. */
export function combinePlans(plans: ReturnType<typeof seatPlan>[], cabin: CabinName): void {
  const short = plans.filter((p): p is { kind: "cabin"; count: number } => p.kind === "cabin");
  if (short.length) throw new SeatsShortError("cabin", Math.min(...short.map((p) => p.count)), cabin);
  const splits = plans.filter((p): p is { kind: "split"; count: number } => p.kind === "split");
  if (splits.length) throw new SeatsShortError("split", Math.min(...splits.map((p) => p.count)), cabin);
}
