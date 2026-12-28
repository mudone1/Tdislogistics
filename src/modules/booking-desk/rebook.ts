import { leadChildOf } from "@/modules/travel-assistant/booking/leadChild";
import { timeLimitAt } from "./holdTimeLimit";
import type { BookingRequest } from "./bookingRequest";

/**
 * "rebook" replying to a ticket whose time limit has passed (TDIS, 2026-12-26):
 * the bot's own saved booking, ready to book again.
 *
 * Air Peace, Aero, Ibom, Arik and ValueJet: the flight goes back on the same
 * PNR. United, Enugu Air, Rano Air and XeJet: a new booking from the saved
 * details, with a new PNR.
 */
const SAME_PNR = new Set(["AIRPEACE", "AERO", "IBOM", "ARIK", "VALUEJET"]);
const NEW_PNR = new Set(["UNITED", "UNITED_USF", "ENUGU", "RANO", "XEJET"]);

/** What of a booking job a rebook needs. */
export interface RebookJob {
  airline: string;
  pnr: string | null;
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string | null;
  preferredDepartureTime: string | null;
  preferredReturnTime: string | null;
  cabinClass: string;
  returnCabinClass: string | null;
  title: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  additionalPassengers: unknown;
  legs: unknown;
  ticketStatus: string;
  holdExpiresAt: string | null;
  totalPayable: unknown;
}

export type RebookAnswer =
  | { status: "ready"; request: BookingRequest; samePnr: boolean; oldTotal: number | null; usf: boolean }
  | { status: "valid"; until: string } // not expired: a holdExpiresAt value
  | { status: "no"; reason: "not_found" | "issued" | "departed" | "running" | "airline" };

/** The saved titles are the airline sites' own: "Mstr" is a boy's "Master". */
const title = (t: string | null | undefined) => (/^mstr$/i.test(t ?? "") ? "Master" : t || null);

export function rebookAnswer(job: RebookJob, now = new Date()): RebookAnswer {
  if (job.ticketStatus === "ISSUED") return { status: "no", reason: "issued" };
  if (!SAME_PNR.has(job.airline) && !NEW_PNR.has(job.airline)) return { status: "no", reason: "airline" };
  const time = job.preferredDepartureTime;
  const leaves = Date.parse(`${job.departureDate}T${time && /^\d{2}:\d{2}$/.test(time) ? time : "23:59"}:00+01:00`);
  if (Number.isFinite(leaves) && leaves <= now.getTime()) return { status: "no", reason: "departed" };
  // ValueJet can take a seat back before its time limit, so its own site is asked instead.
  const until = timeLimitAt(job.holdExpiresAt);
  if (job.airline !== "VALUEJET" && until && until > now) return { status: "valid", until: job.holdExpiresAt! };

  const legs = (Array.isArray(job.legs) ? job.legs : []) as { origin: string; destination: string; date: string; time: string | null; fareClass?: string }[];
  const others = (Array.isArray(job.additionalPassengers) ? job.additionalPassengers : []) as { type?: string; title?: string; firstName: string; lastName: string; dateOfBirth?: string }[];
  const cabin = job.cabinClass as BookingRequest["cabin"];
  const total = job.totalPayable == null ? null : Number(job.totalPayable);
  return {
    status: "ready",
    // A return on Air Peace, Aero, Ibom or Arik is booked new: Add Flight was only shown one way.
    samePnr: SAME_PNR.has(job.airline) && legs.length < 2 && (!job.returnDate || job.airline === "VALUEJET"),
    oldTotal: total != null && Number.isFinite(total) ? total : null,
    usf: job.airline === "UNITED_USF",
    request: {
      airline: (job.airline === "UNITED_USF" ? "UNITED" : job.airline) as BookingRequest["airline"],
      airlineText: null,
      origin: job.origin,
      destination: job.destination,
      date: job.departureDate,
      time,
      returnDate: job.returnDate,
      returnTime: job.preferredReturnTime,
      cabin,
      returnCabin: job.returnCabinClass as BookingRequest["returnCabin"],
      passengers: [
        { title: title(job.title), firstName: job.firstName, lastName: job.lastName, ...leadChildOf(job.legs) },
        ...others.map((p) => ({
          title: title(p.title),
          firstName: p.firstName,
          lastName: p.lastName,
          ...(p.type === "CHILD" || p.type === "INFANT" ? { type: p.type } : {}),
          ...(p.dateOfBirth ? { dateOfBirth: p.dateOfBirth } : {}),
        })),
      ] as BookingRequest["passengers"],
      phone: job.phone,
      email: job.email,
      ...(legs.length > 1 ? { legs: legs.map((l) => ({ origin: l.origin, destination: l.destination, date: l.date, time: l.time ?? null })) } : {}),
      ...(legs.length === 1 && legs[0]!.fareClass ? { futureFare: true } : {}),
    },
  };
}
