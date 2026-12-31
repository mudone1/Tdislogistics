import type { OverlandBooking, OverlandPassenger } from "./overlandRules";

export interface OverlandJobRow {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string | null;
  preferredDepartureTime: string | null;
  preferredReturnTime: string | null;
  cabinClass: string | null;
  returnCabinClass: string | null;
  title: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  additionalPassengers: unknown;
  legs: unknown;
}

/** The booking a queued job asks for. The lead passenger's birth date rides on the job's one journey entry (no new column). */
export function bookingFromJob(job: OverlandJobRow): OverlandBooking {
  const leg = (Array.isArray(job.legs) ? job.legs[0] : null) as { leadDateOfBirth?: string; leadNin?: string } | null;
  const others = (Array.isArray(job.additionalPassengers) ? job.additionalPassengers : []) as { type?: OverlandPassenger["type"]; title: string; firstName: string; lastName: string; dateOfBirth?: string; nin?: string }[];
  const all = [{ type: "ADULT" as const, title: job.title, firstName: job.firstName, lastName: job.lastName, dateOfBirth: leg?.leadDateOfBirth, nin: leg?.leadNin }, ...others];
  const rank = { ADULT: 0, CHILD: 1, INFANT: 2 };
  const passengers = all
    .map((p) => {
      if (!p.dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(p.dateOfBirth)) throw new Error(`Overland needs the date of birth of ${p.firstName} ${p.lastName}`);
      return { type: p.type ?? ("ADULT" as const), title: p.title, firstName: p.firstName, lastName: p.lastName, dateOfBirth: p.dateOfBirth, nin: /^\d{6}$/.test(p.nin ?? "") ? p.nin! : null };
    })
    .sort((a, b) => rank[a.type] - rank[b.type]);
  if (!job.phone || !job.email) throw new Error("Overland needs a phone number and an email");
  return {
    origin: job.origin, destination: job.destination, date: job.departureDate, time: job.preferredDepartureTime || null,
    returnDate: job.returnDate, returnTime: job.preferredReturnTime || null,
    cabin: job.cabinClass ?? "ECONOMY", returnCabin: job.returnCabinClass,
    passengers, phone: job.phone, email: job.email,
  };
}
