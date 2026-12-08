import { isKnownAirport } from "@/skyline/lib/airports";
import { addDays, fromISODate, isISODate, startOfToday, toISODate } from "@/skyline/lib/dates";

// The single object every search produces, whether the customer used the
// form or typed a sentence. Nothing downstream ever sees how it was made.
export type TripType = "ONE_WAY" | "ROUND_TRIP";

export interface Passengers {
  adults: number;
  children: number;
  infants: number;
}

export interface SearchRequest {
  tripType: TripType;
  origin: string | null;
  destination: string | null;
  departDate: string | null;
  returnDate: string | null;
  passengers: Passengers;
}

export type RequiredField = "origin" | "destination" | "departDate" | "returnDate";

export const MAX_PASSENGERS = 9;

export function emptyRequest(today = startOfToday()): SearchRequest {
  return {
    tripType: "ONE_WAY",
    origin: null,
    destination: null,
    departDate: toISODate(addDays(today, 1)),
    returnDate: null,
    passengers: { adults: 1, children: 0, infants: 0 },
  };
}

export function totalPassengers(p: Passengers): number {
  return p.adults + p.children + p.infants;
}

export interface Validation {
  ok: boolean;
  missing: RequiredField[];
  errors: string[];
}

export function validateRequest(req: SearchRequest, today = startOfToday()): Validation {
  const missing: RequiredField[] = [];
  const errors: string[] = [];
  if (!req.origin) missing.push("origin");
  if (!req.destination) missing.push("destination");
  if (!req.departDate) missing.push("departDate");
  if (req.tripType === "ROUND_TRIP" && !req.returnDate) missing.push("returnDate");

  if (req.origin && !isKnownAirport(req.origin)) errors.push("We don't recognise the departure airport.");
  if (req.destination && !isKnownAirport(req.destination)) errors.push("We don't recognise the destination airport.");
  if (req.origin && req.origin === req.destination) errors.push("Departure and destination can't be the same airport.");
  if (req.departDate && (!isISODate(req.departDate) || fromISODate(req.departDate) < today)) errors.push("Departure date is in the past.");
  if (req.tripType === "ROUND_TRIP" && req.returnDate && req.departDate && req.returnDate < req.departDate)
    errors.push("Return date must be on or after the departure date.");

  const p = req.passengers;
  if (!Number.isInteger(p.adults) || p.adults < 1) errors.push("At least one adult must travel.");
  if (p.children < 0 || p.infants < 0) errors.push("Passenger numbers can't be negative.");
  if (p.infants > p.adults) errors.push("Each infant must travel with an adult.");
  if (totalPassengers(p) > MAX_PASSENGERS) errors.push(`A quote can cover at most ${MAX_PASSENGERS} passengers.`);

  return { ok: missing.length === 0 && errors.length === 0, missing, errors };
}

// The search lives in the URL so results can be bookmarked, shared and
// reloaded: ?from=ABV&to=LOS&d=2026-12-12&r=2026-12-15&a=2&c=0&i=0
export function requestToQuery(req: SearchRequest): string {
  const q = new URLSearchParams();
  if (req.origin) q.set("from", req.origin);
  if (req.destination) q.set("to", req.destination);
  if (req.departDate) q.set("d", req.departDate);
  if (req.tripType === "ROUND_TRIP" && req.returnDate) q.set("r", req.returnDate);
  q.set("a", String(req.passengers.adults));
  if (req.passengers.children) q.set("c", String(req.passengers.children));
  if (req.passengers.infants) q.set("i", String(req.passengers.infants));
  return q.toString();
}

export function requestFromQuery(params: URLSearchParams, today = startOfToday()): SearchRequest | null {
  const from = params.get("from")?.toUpperCase() ?? null;
  const to = params.get("to")?.toUpperCase() ?? null;
  const d = params.get("d");
  if (!from || !to || !d) return null;
  const r = params.get("r");
  const int = (v: string | null, f: number) => (v && /^\d+$/.test(v) ? Number(v) : f);
  const req: SearchRequest = {
    tripType: r ? "ROUND_TRIP" : "ONE_WAY",
    origin: from,
    destination: to,
    departDate: isISODate(d) ? d : null,
    returnDate: r && isISODate(r) ? r : null,
    passengers: { adults: int(params.get("a"), 1), children: int(params.get("c"), 0), infants: int(params.get("i"), 0) },
  };
  return validateRequest(req, today).ok ? req : null;
}
