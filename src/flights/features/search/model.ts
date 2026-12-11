import { isKnownAirport, cityOf } from "@/flights/lib/airports";
import { airlineChoice } from "@/flights/lib/airlines";
import { addDays, fromISODate, isISODate, startOfToday, toISODate } from "@/flights/lib/dates";

// The single object every search produces, whether the customer used the
// form or typed a sentence. Nothing downstream ever sees how it was made.
export type TripType = "ONE_WAY" | "ROUND_TRIP" | "MULTI_CITY";

export interface Passengers {
  adults: number;
  children: number;
  infants: number;
}

/** A multi-city flight after the first: it departs from the previous destination. */
export interface NextLeg {
  destination: string | null;
  date: string | null;
}

export interface SearchRequest {
  tripType: TripType;
  /** First flight (every trip type). */
  origin: string | null;
  destination: string | null;
  departDate: string | null;
  /** Round trip only. */
  returnDate: string | null;
  /** Multi-city only: the flights after the first, in order. */
  nextLegs: NextLeg[];
  passengers: Passengers;
  /** Airlines to search (ids from lib/airlines AIRLINE_CHOICES). Empty = every airline. */
  airlines: string[];
  /** Cabin to show (Economy, Premium Economy or Business). Missing or null = every cabin. */
  cabin?: CabinChoice | null;
}

/** The cabins a customer can pick before searching (same values as a flight offer's cabin). */
export type CabinChoice = "Economy" | "Premium Eco" | "Business";
export const CABIN_CHOICES: { value: CabinChoice; label: string; url: string }[] = [
  { value: "Economy", label: "Economy", url: "economy" },
  { value: "Premium Eco", label: "Premium Economy", url: "premium" },
  { value: "Business", label: "Business", url: "business" },
];
export function cabinLabel(c: CabinChoice | null | undefined): string {
  return CABIN_CHOICES.find((x) => x.value === c)?.label ?? "All cabins";
}

export type RequiredField = "origin" | "destination" | "departDate" | "returnDate" | `nextDest${number}` | `nextDate${number}`;

export const MAX_PASSENGERS = 9;
/** Flights in one multi-city journey. */
export const MAX_LEGS = 4;

export function emptyRequest(today = startOfToday()): SearchRequest {
  return {
    tripType: "ONE_WAY",
    origin: null,
    destination: null,
    departDate: toISODate(addDays(today, 1)),
    returnDate: null,
    nextLegs: [],
    passengers: { adults: 1, children: 0, infants: 0 },
    airlines: [],
  };
}

export function totalPassengers(p: Passengers): number {
  return p.adults + p.children + p.infants;
}

/** The value behind a required field (for highlighting and clarifying questions). */
export function fieldValue(req: SearchRequest, f: RequiredField): string | null {
  const m = /^next(Dest|Date)(\d+)$/.exec(f);
  if (m) {
    const leg = req.nextLegs[Number(m[2])];
    return (m[1] === "Dest" ? leg?.destination : leg?.date) ?? null;
  }
  return req[f as "origin" | "destination" | "departDate" | "returnDate"];
}

/** A copy of the request with one field set. */
export function withField(req: SearchRequest, f: RequiredField, value: string | null): SearchRequest {
  const m = /^next(Dest|Date)(\d+)$/.exec(f);
  if (!m) return { ...req, [f]: value };
  const i = Number(m[2]);
  const nextLegs = [...req.nextLegs];
  while (nextLegs.length <= i) nextLegs.push({ destination: null, date: null });
  nextLegs[i] = { ...nextLegs[i]!, [m[1] === "Dest" ? "destination" : "date"]: value };
  return { ...req, nextLegs };
}

/** Where multi-city flight i+1 (nextLegs[i]) departs from. */
export function nextLegOrigin(req: SearchRequest, i: number): string | null {
  return i === 0 ? req.destination : req.nextLegs[i - 1]?.destination ?? null;
}

export interface JourneyLeg {
  origin: string;
  destination: string;
  date: string;
  /** "Outbound", "Return", or "Flight 1", "Flight 2", ... */
  label: string;
}

/** Every flight of the journey, in order. Fields still missing are left out. */
export function journeyLegs(req: SearchRequest): JourneyLeg[] {
  const legs: JourneyLeg[] = [];
  const multi = req.tripType === "MULTI_CITY";
  const label = (i: number) => (multi ? `Flight ${i + 1}` : i === 0 ? "Outbound" : "Return");
  if (!req.origin || !req.destination || !req.departDate) return legs;
  legs.push({ origin: req.origin, destination: req.destination, date: req.departDate, label: label(0) });
  if (req.tripType === "ROUND_TRIP" && req.returnDate) {
    legs.push({ origin: req.destination, destination: req.origin, date: req.returnDate, label: label(1) });
  }
  if (multi) {
    req.nextLegs.forEach((l, i) => {
      const from = nextLegOrigin(req, i);
      if (from && l.destination && l.date) legs.push({ origin: from, destination: l.destination, date: l.date, label: label(i + 1) });
    });
  }
  return legs;
}

/** "ABV → LOS → JOS" */
export function journeyRoute(req: SearchRequest): string {
  if (req.tripType === "ROUND_TRIP") return `${req.origin} ⇄ ${req.destination}`;
  return [req.origin, req.destination, ...(req.tripType === "MULTI_CITY" ? req.nextLegs.map((l) => l.destination) : [])]
    .filter(Boolean)
    .join(" → ");
}

export function journeyCities(req: SearchRequest): string {
  const codes = req.tripType === "ROUND_TRIP"
    ? [req.origin, req.destination, req.origin]
    : [req.origin, req.destination, ...(req.tripType === "MULTI_CITY" ? req.nextLegs.map((l) => l.destination) : [])];
  return codes.filter((c): c is string => !!c).map(cityOf).join(" → ");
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

  if (req.tripType === "MULTI_CITY") {
    if (req.nextLegs.length === 0) errors.push("Add at least one more flight for a multi-city trip.");
    if (req.nextLegs.length + 1 > MAX_LEGS) errors.push(`A multi-city trip can have at most ${MAX_LEGS} flights.`);
    let prevDate = req.departDate;
    req.nextLegs.forEach((l, i) => {
      const n = i + 2;
      if (!l.destination) missing.push(`nextDest${i}`);
      if (!l.date) missing.push(`nextDate${i}`);
      const from = nextLegOrigin(req, i);
      if (l.destination && !isKnownAirport(l.destination)) errors.push(`We don't recognise the airport for flight ${n}.`);
      if (l.destination && from && l.destination === from) errors.push(`Flight ${n} can't depart from and arrive at the same airport.`);
      if (l.date && !isISODate(l.date)) errors.push(`Flight ${n} has an invalid date.`);
      else if (l.date && prevDate && l.date < prevDate) errors.push(`Flight ${n} can't be before the flight before it.`);
      if (l.date) prevDate = l.date;
    });
  }

  for (const id of req.airlines) if (!airlineChoice(id)) errors.push("We don't recognise one of the chosen airlines.");

  const p = req.passengers;
  if (!Number.isInteger(p.adults) || p.adults < 1) errors.push("At least one adult must travel.");
  if (p.children < 0 || p.infants < 0) errors.push("Passenger numbers can't be negative.");
  if (p.infants > p.adults) errors.push("Each infant must travel with an adult.");
  if (totalPassengers(p) > MAX_PASSENGERS) errors.push(`A quote can cover at most ${MAX_PASSENGERS} passengers.`);

  return { ok: missing.length === 0 && errors.length === 0, missing, errors };
}

// The search lives in the URL so results can be bookmarked, shared and
// reloaded: ?from=ABV&to=LOS&d=2026-12-12&r=2026-12-15&a=2&c=0&i=0
// Multi-city adds n=JOS:2027-01-02,KAN:2027-01-05; chosen airlines al=AIRPEACE,UNITED;
// a chosen cabin cb=economy|premium|business.
export function requestToQuery(req: SearchRequest): string {
  const q = new URLSearchParams();
  if (req.origin) q.set("from", req.origin);
  if (req.destination) q.set("to", req.destination);
  if (req.departDate) q.set("d", req.departDate);
  if (req.tripType === "ROUND_TRIP" && req.returnDate) q.set("r", req.returnDate);
  if (req.tripType === "MULTI_CITY" && req.nextLegs.length) q.set("n", req.nextLegs.map((l) => `${l.destination ?? ""}:${l.date ?? ""}`).join(","));
  q.set("a", String(req.passengers.adults));
  if (req.passengers.children) q.set("c", String(req.passengers.children));
  if (req.passengers.infants) q.set("i", String(req.passengers.infants));
  if (req.airlines.length) q.set("al", req.airlines.join(","));
  const cb = CABIN_CHOICES.find((x) => x.value === req.cabin);
  if (cb) q.set("cb", cb.url);
  return q.toString();
}

export function requestFromQuery(params: URLSearchParams, today = startOfToday()): SearchRequest | null {
  const from = params.get("from")?.toUpperCase() ?? null;
  const to = params.get("to")?.toUpperCase() ?? null;
  const d = params.get("d");
  if (!from || !to || !d) return null;
  const r = params.get("r");
  const n = params.get("n");
  const int = (v: string | null, f: number) => (v && /^\d+$/.test(v) ? Number(v) : f);
  const nextLegs: NextLeg[] = n
    ? n.split(",").slice(0, MAX_LEGS - 1).map((s) => {
        const [dest, date] = s.split(":");
        return { destination: dest ? dest.toUpperCase() : null, date: date && isISODate(date) ? date : null };
      })
    : [];
  const req: SearchRequest = {
    tripType: nextLegs.length ? "MULTI_CITY" : r ? "ROUND_TRIP" : "ONE_WAY",
    origin: from,
    destination: to,
    departDate: isISODate(d) ? d : null,
    returnDate: !nextLegs.length && r && isISODate(r) ? r : null,
    nextLegs,
    passengers: { adults: int(params.get("a"), 1), children: int(params.get("c"), 0), infants: int(params.get("i"), 0) },
    airlines: (params.get("al") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
  };
  const cabin = CABIN_CHOICES.find((x) => x.url === params.get("cb")?.toLowerCase())?.value;
  if (cabin) req.cabin = cabin;
  return validateRequest(req, today).ok ? req : null;
}
