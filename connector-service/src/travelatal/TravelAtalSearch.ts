import type { FlightOption, FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";

// International flight search via travelatal.com — used as the sole source
// for INTERNATIONAL routes (see looksInternational() in
// ConversationOrchestrator.ts). Domestic Nigerian routes still go through
// the VARS-platform / ValueJet connectors and are untouched by this file.
//
// Calls the same public JSON API the travelatal.com website itself uses
// (captured live 2026-12-03 from a Lagos -> London search), instead of
// driving the website in a browser. The old Playwright version broke when
// the search form moved from /flight-booking to the homepage and the trip
// type started defaulting to Round Trip — it hung on the origin field and
// hit the 25s per-airline timeout. The API needs no login and answers in
// ~1s (save) + ~5-10s (offers):
//   1. POST api/flight-request/save   -> { flightRequestId, sessionId }
//   2. GET  api/flight-offers/fetch?flightRequestId=..&sessionId=..
//        -> { flightOffers: { offerInfos: [...] } }

const API_BASE = "https://api.travelatal.com/";
const SAVE_URL = `${API_BASE}api/flight-request/save`;
const OFFERS_URL = `${API_BASE}api/flight-offers/fetch`;

// Under the orchestrator's 25s per-airline timeout so a slow TravelAtal
// produces a clear error message here rather than a generic timeout.
const SAVE_TIMEOUT_MS = 9_000;
const OFFERS_TIMEOUT_MS = 15_000;

// One search returns 100+ offers. A WhatsApp reply can't usefully list them
// all, so keep the cheapest few per airline (after collapsing duplicate
// departures) and the cheapest airlines overall.
const MAX_PER_AIRLINE = 3;
const MAX_AIRLINES = 8;

// TDIS service markup added to every TravelAtal fare before it's shown, so
// quotes already include it. Override with TRAVELATAL_MARKUP_NGN on the
// connector-service (set 0 to show TravelAtal's raw price).
const DEFAULT_MARKUP_NGN = 150_000;
function markupNgn(): number {
  const raw = process.env.TRAVELATAL_MARKUP_NGN;
  const n = raw != null && raw.trim() !== "" ? Number(raw) : DEFAULT_MARKUP_NGN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : DEFAULT_MARKUP_NGN;
}

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json",
  origin: "https://www.travelatal.com",
  referer: "https://www.travelatal.com/",
};

interface Airport {
  iataCode?: string | null;
  city?: string | null;
}
interface Segment {
  number?: string | null;
  segmentDeparture?: { at?: string | null; airport?: Airport | null } | null;
  segmentArrival?: { at?: string | null; airport?: Airport | null } | null;
  carrier?: { name?: string | null; iataCode?: string | null } | null;
}
interface Itinerary {
  duration?: string | null;
  durationInMinutes?: number | null;
  segments?: Segment[] | null;
}
interface FareDetail {
  cabin?: string | null;
  includedCheckedBags?: { quantity?: number | null; weight?: number | null; weightUnit?: string | null } | null;
}
interface OfferInfo {
  durationInMinutes?: number | null;
  numberOfBookableSeats?: number | null;
  itineraries?: Itinerary[] | null;
  price?: { currency?: string | null; total?: string | null; grandTotal?: string | null } | null;
  travelerPricings?: Array<{ fareDetailsBySegment?: FareDetail[] | null }> | null;
}

function buildFlightRequest(query: FlightSearchQuery, flightClass: string) {
  // Shape copied from the website's own request (searchMeta.flightRequest in
  // the offers response) — including the API's own "CurrrencyCode" typo.
  return {
    DirectFlightOnly: false,
    FlightClass: flightClass,
    CurrrencyCode: "NGN",
    DateWindow: false,
    Travelers: { NumberOfAdults: 1, NumberOfChildren: 0, NumberOfInfants: 0 },
    RouteModel: 0, // 0 = one way
    SearchRows: "",
    OneWay: {
      OriginLocationCode: query.origin.toUpperCase(),
      OriginDestinationCode: query.destination.toUpperCase(),
      DepartureDate: query.date,
    },
    RoundTrip: { OriginLocationCode: "", OriginDestinationCode: "", DepartureDate: "", ReturnDate: "" },
  };
}

async function fetchJson<T>(url: string, init: RequestInit, timeoutMs: number, step: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      throw new Error(`TravelAtal ${step} timed out after ${timeoutMs / 1000}s`);
    }
    throw new Error(`TravelAtal ${step} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`TravelAtal ${step} HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  }
  return (await res.json()) as T;
}

// "2026-12-15T13:15:00+00:00" -> "13:15". The site shows these wall-clock
// times as local airport time (the "+00:00" suffix is not a real UTC
// offset), so take the digits as-is rather than converting time zones.
function clockTime(at: string | null | undefined): string | null {
  const m = at?.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : null;
}

function toOption(offer: OfferInfo, query: FlightSearchQuery): FlightOption | null {
  const itinerary = offer.itineraries?.[0];
  const segments = itinerary?.segments ?? [];
  if (segments.length === 0) return null;
  const first = segments[0];
  const last = segments[segments.length - 1];

  const departureTime = clockTime(first.segmentDeparture?.at);
  const totalRaw = offer.price?.grandTotal ?? offer.price?.total;
  const baseFare = totalRaw != null && !Number.isNaN(parseFloat(totalRaw)) ? Math.round(parseFloat(totalRaw)) : null;
  if (!departureTime || baseFare == null) return null;

  const currency = offer.price?.currency || "NGN";
  // Markup is in Naira, so only apply it to Naira prices.
  const fare = currency === "NGN" ? baseFare + markupNgn() : baseFare;
  const stops = segments.length - 1;
  const airline = first.carrier?.name?.trim() || "International Flight";
  const fareDetail = offer.travelerPricings?.[0]?.fareDetailsBySegment?.[0];
  const cabin = fareDetail?.cabin || "Economy";
  const bags = fareDetail?.includedCheckedBags;
  const baggage =
    bags?.quantity != null
      ? `${bags.quantity}x${bags.weight ?? ""}${bags.weightUnit ?? ""} checked`
      : null;
  const via = segments
    .slice(0, -1)
    .map((s) => s.segmentArrival?.airport?.iataCode)
    .filter(Boolean)
    .join(", ");

  return {
    airline,
    flightNumber: segments.map((s) => s.number).filter(Boolean).join(" / ") || null,
    departureTime,
    arrivalTime: clockTime(last.segmentArrival?.at),
    date: query.date,
    durationMinutes: itinerary?.durationInMinutes ?? offer.durationInMinutes ?? null,
    fare,
    currency,
    seatStatus: stops === 0 ? "Non-stop" : `${stops} stop${stops > 1 ? "s" : ""}${via ? ` via ${via}` : ""}`,
    // The shared formatter (formatFlightResults.ts) only prints fares that
    // appear in fareClasses, so the offer's single price goes here too.
    fareClasses: [
      {
        name: cabin,
        fare,
        currency,
        soldOut: false,
        // TravelAtal reports 0 when it doesn't know — never show that as "0 seats left".
        seatsLeft: offer.numberOfBookableSeats && offer.numberOfBookableSeats > 0 ? offer.numberOfBookableSeats : null,
        refundPolicy: null,
        baggage,
      },
    ],
    raw: JSON.stringify({
      flights: segments.map((s) => ({
        number: s.number,
        from: s.segmentDeparture?.airport?.iataCode,
        departs: s.segmentDeparture?.at,
        to: s.segmentArrival?.airport?.iataCode,
        arrives: s.segmentArrival?.at,
      })),
      duration: itinerary?.duration,
      travelatalTotal: totalRaw,
      shownFareIncludingMarkup: fare,
    }),
  };
}

// Air Peace fares must come from Air Peace itself, never a third party, so
// any TravelAtal offer with an Air Peace (P4) leg is dropped entirely.
const EXCLUDED_CARRIER_CODES = new Set(["P4"]);
const EXCLUDED_CARRIER_NAME = /air\s*peace/i;

function involvesExcludedCarrier(offer: OfferInfo): boolean {
  return (offer.itineraries ?? []).some((it) =>
    (it.segments ?? []).some(
      (s) =>
        EXCLUDED_CARRIER_CODES.has((s.carrier?.iataCode ?? "").toUpperCase()) ||
        EXCLUDED_CARRIER_NAME.test(s.carrier?.name ?? "") ||
        /^P4\d/i.test(s.number ?? "")
    )
  );
}

// Cheapest offer per (airline, departure time), at most MAX_PER_AIRLINE per
// airline, for the MAX_AIRLINES cheapest airlines.
function shortlist(options: FlightOption[]): FlightOption[] {
  const byKey = new Map<string, FlightOption>();
  for (const o of options) {
    const key = `${o.airline}|${o.departureTime}`;
    const existing = byKey.get(key);
    if (!existing || (o.fare ?? Infinity) < (existing.fare ?? Infinity)) byKey.set(key, o);
  }

  const byAirline = new Map<string, FlightOption[]>();
  for (const o of byKey.values()) {
    if (!byAirline.has(o.airline)) byAirline.set(o.airline, []);
    byAirline.get(o.airline)!.push(o);
  }

  return Array.from(byAirline.values())
    .map((opts) => opts.sort((a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity)).slice(0, MAX_PER_AIRLINE))
    .sort((a, b) => (a[0].fare ?? Infinity) - (b[0].fare ?? Infinity))
    .slice(0, MAX_AIRLINES)
    .flat();
}

// Quote cabin -> TravelAtal FlightClass. "BUSINESS" checked live 2026-12-08.
const FLIGHT_CLASS_FOR_CABIN: Record<string, string> = {
  Economy: "ECONOMY",
  "Premium Eco": "PREMIUM_ECONOMY",
  Business: "BUSINESS",
};

// One TravelAtal search per requested cabin (Economy only by default), run
// together. Each cabin gets its own shortlist, so Business fares aren't
// pushed out by cheaper Economy ones.
export async function searchTravelAtalFlights(query: FlightSearchQuery): Promise<FlightSearchResult> {
  const classes = Array.from(
    new Set((query.cabins?.length ? query.cabins : ["Economy"]).map((c) => FLIGHT_CLASS_FOR_CABIN[c]).filter(Boolean))
  );
  if (classes.length === 0) classes.push("ECONOMY");
  const settled = await Promise.allSettled(classes.map((flightClass) => searchOneClass(query, flightClass)));
  const options = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  const firstError = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
  // Only fail when every cabin failed; otherwise show what came back.
  if (options.length === 0 && firstError) throw firstError.reason;
  return { query, options, searchedAt: new Date().toISOString() };
}

async function searchOneClass(query: FlightSearchQuery, flightClass: string): Promise<FlightOption[]> {
  const logTag = `[TravelAtal ${flightClass}]`;
  console.log(`${logTag} search ${query.origin}->${query.destination} on ${query.date}`);

  const saved = await fetchJson<{ flightRequestId?: string; sessionId?: string }>(
    SAVE_URL,
    { method: "POST", headers: HEADERS, body: JSON.stringify(buildFlightRequest(query, flightClass)) },
    SAVE_TIMEOUT_MS,
    "search request"
  );
  if (!saved.flightRequestId || !saved.sessionId) {
    throw new Error("TravelAtal search request returned no flightRequestId/sessionId");
  }

  const url = `${OFFERS_URL}?flightRequestId=${encodeURIComponent(saved.flightRequestId)}&sessionId=${encodeURIComponent(saved.sessionId)}`;
  const data = await fetchJson<{ flightOffers?: { offerInfos?: OfferInfo[] | null } | null }>(
    url,
    { method: "GET", headers: HEADERS },
    OFFERS_TIMEOUT_MS,
    "offers"
  );

  const offers = data.flightOffers?.offerInfos ?? [];
  const all = offers
    .filter((o) => !involvesExcludedCarrier(o))
    .map((o) => toOption(o, query))
    .filter((o): o is FlightOption => o !== null);
  const options = shortlist(all);
  console.log(`${logTag} ${offers.length} offers -> ${all.length} parsed -> ${options.length} shown`);
  return options;
}
