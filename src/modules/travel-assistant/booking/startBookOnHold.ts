import { BookingJobRepository } from "../storage/BookingJobRepository";
import { connectorServiceClient } from "../../../lib/connectorServiceClient";
import { HELPER_STALE_MS, helperSilentFor } from "./overland/overlandHelperState";
import type { AirlineKey, CabinClass } from "@prisma/client";

// Airlines with a Book-on-Hold automation wired up. Others are rejected up
// front rather than creating a job that could never run. Keep in sync with
// BOOK_ON_HOLD_HANDLERS in connector-service/src/server.ts.
//
// ENUGU is the only one verified end-to-end through a real booking. UNITED,
// RANO, and XEJET share Enugu's exact login mechanism (see VarsBookOnHold.ts)
// but their booking-flow selectors (fare classband names, passenger form
// field ids, payment options) are not independently confirmed — listing
// them here makes them reachable for that verification, not a claim they're
// production-ready. VALUEJET runs on an entirely different platform (KIU,
// not VARS — see ValueJetBookOnHold.ts) built from a written spec rather
// than a live-verified DOM; same "reachable for verification, not yet
// proven" status as UNITED/RANO/XEJET.
export const BOOKABLE_AIRLINES = new Set<AirlineKey>(["ENUGU", "UNITED", "RANO", "XEJET", "VALUEJET", "AIRPEACE", "AERO", "IBOM", "ARIK"]);

export interface StartBookOnHoldInput {
  airline: AirlineKey;
  sessionKey?: string | null;
  origin: string;
  destination: string;
  departureDate: string; // YYYY-MM-DD
  returnDate?: string | null; // omit for one-way
  title?: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  // Passengers beyond the lead one above, same PNR — adults share the lead
  // passenger's phone/email rather than having their own; child/infant
  // passengers need dateOfBirth instead (see VarsBookOnHold.ts). Omit for a
  // single-passenger hold (unchanged default).
  additionalPassengers?: {
    type?: "ADULT" | "CHILD" | "INFANT";
    title: string;
    firstName: string;
    lastName: string;
    dateOfBirth?: string;
    nin?: string; // Overland: last 6 digits
  }[];
  // Which specific flight to book on each leg, when the route/date has more
  // than one — resolved upstream (search count -> ask the user if needed)
  // before this is called. Omit only when that leg is already known to
  // have exactly one flight.
  preferredDepartureTime?: string | null;
  preferredReturnTime?: string | null;
  cabinClass?: CabinClass | null;
  returnCabinClass?: CabinClass | null; // the return's cabin, when it differs
  // A multi-city hold: every journey on one PNR, in order (TDIS, 2026-12-21).
  // Multi-city journeys; or one entry carrying Future Fare's class (TDIS, 2026-12-22).
  legs?: { origin: string; destination: string; date: string; time: string | null; fareClass?: string; leadDateOfBirth?: string; leadType?: "CHILD"; rebookOf?: string; samePnr?: boolean; payNow?: { total: number } }[] | null;
  createdBy?: string | null;
  userId?: string | null;
}

export interface StartBookOnHoldResult {
  jobId: string;
  status: "PENDING" | "FAILED";
  error?: string;
}

// Creates a PENDING BookingJob row and asks connector-service to run it.
// Shared by the REST route (POST /api/assistant/book-hold) and the chat
// orchestrator so both create-and-trigger through one code path. Never waits
// for the multi-minute run — that outcome is written back to the row and
// polled from there. If the trigger itself can't be delivered, the job is
// marked FAILED so no client polls a run that will never start.
export async function startBookOnHold(input: StartBookOnHoldInput): Promise<StartBookOnHoldResult> {
  // Overland is booked by the helper on a TDIS computer, which takes the job
  // from the queue itself. Off: said straight away, nothing queued.
  const overland = input.airline === "OVERLAND";
  if (overland && (await helperSilentFor()) > HELPER_STALE_MS) {
    return { jobId: "", status: "FAILED", error: "the Overland booking computer is off or offline. Turn it on and sign in to Windows, then send \"reset\"" };
  }
  const job = await BookingJobRepository.create({
    airline: input.airline,
    sessionKey: input.sessionKey ?? null,
    origin: input.origin.toUpperCase(),
    destination: input.destination.toUpperCase(),
    departureDate: input.departureDate,
    returnDate: input.returnDate ?? null,
    title: input.title,
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone,
    email: input.email,
    additionalPassengers: input.additionalPassengers,
    preferredDepartureTime: input.preferredDepartureTime ?? null,
    preferredReturnTime: input.preferredReturnTime ?? null,
    cabinClass: input.cabinClass ?? null,
    returnCabinClass: input.returnCabinClass ?? null,
    legs: input.legs ?? null,
    createdBy: input.createdBy ?? null,
    userId: input.userId ?? null,
  });
  if (overland) return { jobId: job.id, status: "PENDING" };

  try {
    const { ok, status, body } = await connectorServiceClient.bookHold(job.id);
    if (!ok) {
      const bodyText = body && typeof body === "object" ? JSON.stringify(body) : String(body || "");
      const reason = (body as { error?: string })?.error || `connector-service returned ${status}${bodyText ? `: ${bodyText}` : ""}`;
      await BookingJobRepository.markFailed(job.id, "UNKNOWN", reason, 0);
      return { jobId: job.id, status: "FAILED", error: reason };
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await BookingJobRepository.markFailed(job.id, "PORTAL_UNAVAILABLE", reason, 0);
    return { jobId: job.id, status: "FAILED", error: reason };
  }

  return { jobId: job.id, status: "PENDING" };
}
