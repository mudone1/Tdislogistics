import { prisma } from "@/lib/prisma";
import { adultBirthDate } from "@/modules/travel-assistant/booking/adultBirthDate";
import { startBookOnHold } from "@/modules/travel-assistant/booking/startBookOnHold";
import { bookingLoginsFor, toDeskAirline } from "@/modules/staff/airlineLogins";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { futureFareClass, type BookingRequest } from "@/modules/booking-desk/bookingRequest";
import { PAY_NOW_AIRLINES, withPayNow } from "@/modules/travel-assistant/booking/vars-platform/payNow";
import { CHILD_ALONE_AIRLINES, withLeadChild } from "@/modules/travel-assistant/booking/leadChild";
import { findRebook } from "@/modules/booking-desk/rebookLookup";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { request, departureTime, userId, sessionKey, createdBy, groupName } — starts the
// hold with the picked staff member's own login. Returns { jobId, status }.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as {
    request?: BookingRequest;
    departureTime?: string;
    returnTime?: string;
    userId?: string;
    sessionKey?: string;
    createdBy?: string;
    groupName?: string;
    rebook?: { pnr: string; samePnr: boolean; more?: boolean; byHand?: boolean }; // more: the rest of a party split over two bookings; byHand: staff booked it, the PNR was read
    payNow?: { total: number }; // approved in the control room: bought by invoice at this total
  };
  const r = body.request;
  const airline = toDeskAirline(r?.airline);
  if (!r || !airline || !r.origin || !r.destination || !r.date || !r.phone || !r.email || !r.passengers?.length) {
    return Response.json({ error: "Booking details incomplete" }, { status: 400 });
  }
  // Multi-city: every journey on one PNR (TDIS, 2026-12-21).
  const multiCity = Array.isArray(r.legs) && r.legs.length > 1 ? r.legs.map((l) => ({ origin: l.origin, destination: l.destination, date: l.date, time: l.time ?? null })) : null;
  if (multiCity && (multiCity.length > 4 || multiCity.some((l) => !/^[A-Z]{3}$/.test(l.origin ?? "") || !/^[A-Z]{3}$/.test(l.destination ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(l.date ?? "")))) {
    return Response.json({ error: "Multi-city journeys incomplete" }, { status: 400 });
  }
  const login = (await bookingLoginsFor(airline)).find((l) => l.userId === body.userId);
  if (!login) return Response.json({ error: "That staff member has no saved login for this airline" }, { status: 400 });

  const payNow = body.payNow ? Number(body.payNow.total) : null;
  if (payNow != null) {
    if (!PAY_NOW_AIRLINES.has(airline) || !(payNow >= 1000)) return Response.json({ error: "This airline can't be paid by the bot" }, { status: 400 });
    const last = await prisma.airlineBalanceHistory.findFirst({ where: { airline, syncStatus: "SUCCESS" }, orderBy: { retrievedAt: "desc" }, select: { balance: true } });
    if (last && Number(last.balance) < payNow) {
      return Response.json({ jobId: "", status: "FAILED", lowBalance: Number(last.balance), error: "The airline balance is too low" }, { status: 409 });
    }
  }

  // Overland asks every passenger's date of birth: an adult without one gets a
  // date from 1980 to 1990, as on Air Peace (TDIS, 2026-12-24).
  const overland = airline === "OVERLAND";
  if (overland) r.passengers = r.passengers.map((p) => (p.type || p.dateOfBirth ? p : { ...p, dateOfBirth: adultBirthDate() }));
  // "rebook": looked at once more, as minutes can pass before a login is picked.
  const rebook = body.rebook?.pnr ? { rebookOf: body.rebook.pnr.trim().toUpperCase(), ...(body.rebook.samePnr ? { samePnr: true } : {}) } : null;
  if (rebook && !body.rebook!.more) {
    const now = await findRebook(rebook.rebookOf);
    const byHand = body.rebook!.byHand === true && now.status === "no" && now.reason === "not_found";
    if (now.status !== "ready" && !byHand) {
      const why = now.status === "valid" ? "it is still valid" : now.reason === "running" ? "it is being rebooked already" : now.reason;
      return Response.json({ jobId: "", status: "FAILED", error: `${rebook.rebookOf} wasn't rebooked: ${why}` }, { status: 409 });
    }
  }
  const [lead, ...others] = r.passengers;
  // No adult on it: a child goes as a child where the airline allows it, never
  // as an adult (a 4-year-old was held as one, TDIS, 2026-12-28). Infants never go alone.
  if (lead.type) {
    const name = `${lead.firstName} ${lead.lastName}`;
    const why =
      r.passengers.some((p) => p.type === "INFANT") ? "An infant can't be booked without an adult."
      : !CHILD_ALONE_AIRLINES.has(airline) ? "This airline's site doesn't take a child without an adult."
      : !lead.dateOfBirth ? `The date of birth for ${name} is missing.`
      : null;
    if (why) return Response.json({ jobId: "", status: "FAILED", error: why }, { status: 409 });
  }
  if (overland && r.passengers.some((p) => !p.dateOfBirth)) return Response.json({ error: "Overland needs every passenger's date of birth" }, { status: 400 });
  if (overland && r.passengers.some((p) => p.type !== "INFANT" && !/^\d{6}$/.test(p.nin ?? ""))) return Response.json({ jobId: "", status: "FAILED", error: "Overland needs the last 6 digits of every passenger's NIN. Please send the request again with them." }, { status: 409 });
  const plainLegs = rebook ? withRebook(multiCity, r, rebook) : multiCity ?? (overland ? [{ origin: r.origin, destination: r.destination, date: r.date, time: null, leadDateOfBirth: lead.dateOfBirth, leadNin: lead.nin }] : futureFareClass(r) ? [{ origin: r.origin, destination: r.destination, date: r.date, time: null, fareClass: futureFareClass(r)! }] : null);
  const jobLegs = lead.type ? withLeadChild(plainLegs ?? [{ origin: r.origin, destination: r.destination, date: r.date, time: null }], lead.dateOfBirth!) : plainLegs;
  const result = await startBookOnHold({
    airline,
    userId: login.userId,
    sessionKey: body.sessionKey ?? null,
    origin: r.origin,
    destination: r.destination,
    departureDate: r.date,
    cabinClass: r.cabin ?? "ECONOMY",
    returnCabinClass: r.returnDate && r.returnCabin && r.returnCabin !== r.cabin ? r.returnCabin : null,
    // Future Fare: its class rides on the job's one journey entry (no new column).
    // A rebook's old PNR rides there too, on the first journey.
    legs: payNow != null ? withPayNow(jobLegs ?? [{ origin: r.origin, destination: r.destination, date: r.date, time: null }], payNow) : jobLegs,
    returnDate: r.returnDate ?? null,
    preferredReturnTime: r.returnDate ? (body.returnTime ?? null) : null,
    title: lead.type ? portalTitle(lead.title, lead.type) : (lead.title ?? undefined),
    firstName: lead.firstName,
    lastName: lead.lastName,
    phone: r.phone,
    email: r.email,
    additionalPassengers: others.map((p) => ({
      type: p.type ?? ("ADULT" as const),
      title: portalTitle(p.title, p.type),
      firstName: p.firstName,
      lastName: p.lastName,
      ...((p.type || overland) && p.dateOfBirth ? { dateOfBirth: p.dateOfBirth } : {}),
      ...(overland && p.nin ? { nin: p.nin } : {}),
    })),
    preferredDepartureTime: body.departureTime ?? null,
    createdBy: body.createdBy ?? `booking-desk:${login.name}`,
  }).catch((err: unknown) => ({ jobId: "", status: "FAILED" as const, error: err instanceof Error ? err.message : String(err) }));
  // The customer group's name, for the bot bookings page (best effort).
  if (result.jobId && body.groupName) {
    await prisma.bookingJob.update({ where: { id: result.jobId }, data: { groupName: body.groupName.slice(0, 200) } }).catch(() => null);
  }
  return Response.json(result, { status: result.status === "FAILED" ? 502 : 202 });
}

function withRebook(multiCity: { origin: string; destination: string; date: string; time: string | null }[] | null, r: BookingRequest, rebook: { rebookOf: string; samePnr?: boolean }) {
  const fareClass = futureFareClass(r);
  const legs = multiCity ?? [{ origin: r.origin!, destination: r.destination!, date: r.date!, time: null, ...(fareClass ? { fareClass } : {}) }];
  return legs.map((l, i) => (i === 0 ? { ...l, ...rebook } : l));
}

// The airline sites' title lists: boys are "Mstr"; an infant boy is "Mr"
// (VarsBookOnHold.ts); girls are "Miss".
function portalTitle(title: string | null, type?: "CHILD" | "INFANT"): string {
  if (type === "INFANT") return title === "Miss" ? "Miss" : "Mr";
  if (title === "Master") return "Mstr";
  return title ?? "Mr";
}
