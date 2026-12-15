// International fares from Duffel (https://duffel.com), TDIS's flight data
// provider since 2026-12-15 (Google Flights stopped answering the bot).
//
// POST /air/offer_requests?return_offers=true with one slice and one adult
// per cabin asked for. Offers come in the Duffel account's billing currency
// (USD/GBP/EUR...), converted here to NGN, then the same markup as before
// (INTERNATIONAL_MARKUP_PERCENT, else GOOGLE_FLIGHTS_MARKUP_PERCENT, default
// 3%) and Air Peace's ₦100 rounding. The same shortlist as before: the
// cheapest few per airline, Air Peace and any airline the customer named kept.
//
// Settings (Railway, connector-service):
//   DUFFEL_ACCESS_TOKEN     the Duffel access token (test or live)
//   FX_RATE_<CUR>_NGN       optional fixed rate, e.g. FX_RATE_USD_NGN=1550;
//                           without it a live market rate is fetched hourly

import type { FlightOption, FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";
import { roundAirPeaceFare } from "../flybro/FlyBroSearch";
import { markupPercent, shortlist } from "../googleflights/GoogleFlightsSearch";

const API = "https://api.duffel.com/air/offer_requests?return_offers=true&supplier_timeout=30000";
const FETCH_TIMEOUT_MS = 38_000;

/**
 * Customer searches use Duffel only with a LIVE token: a test token
 * (duffel_test_...) returns made-up flights such as "Duffel Airways", which
 * must never reach a quote. DUFFEL_ALLOW_TEST=true lets a test token through
 * for trying the connection.
 */
export function duffelConfigured(): boolean {
  const token = process.env.DUFFEL_ACCESS_TOKEN?.trim() ?? "";
  if (!token) return false;
  if (token.startsWith("duffel_live_")) return true;
  return (process.env.DUFFEL_ALLOW_TEST ?? "").trim().toLowerCase() === "true";
}

// Quote cabin -> Duffel cabin_class, and the fare-class name the quote's cabin filter reads.
const CABINS: Record<string, { cabin: string; name: string }> = {
  Economy: { cabin: "economy", name: "Economy" },
  "Premium Eco": { cabin: "premium_economy", name: "Premium Economy" },
  Business: { cabin: "business", name: "Business" },
  First: { cabin: "first", name: "First" },
};

// --- Exchange rate to NGN ---
const rates = new Map<string, { rate: number; at: number }>();

export async function ngnRate(currency: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  const cur = currency.toUpperCase();
  if (cur === "NGN") return 1;
  const fixed = Number(process.env[`FX_RATE_${cur}_NGN`]);
  if (Number.isFinite(fixed) && fixed > 0) return fixed;
  const cached = rates.get(cur);
  if (cached && Date.now() - cached.at < 60 * 60_000) return cached.rate;
  const res = await fetchImpl(`https://api.exchangerate-api.com/v4/latest/${cur}`);
  if (!res.ok) throw new Error(`exchange rate ${cur}->NGN: HTTP ${res.status}`);
  const rate = ((await res.json()) as { rates?: Record<string, number> }).rates?.NGN;
  // A wrong price is worse than none: no rate, no quote.
  if (!rate || !(rate > 0)) throw new Error(`exchange rate ${cur}->NGN missing`);
  rates.set(cur, { rate, at: Date.now() });
  return rate;
}

// --- Offers -> quote options ---
interface DuffelSegment {
  departing_at?: string;
  arriving_at?: string;
  origin?: { iata_code?: string };
  destination?: { iata_code?: string };
  marketing_carrier?: { iata_code?: string; name?: string };
  marketing_carrier_flight_number?: string;
  passengers?: { baggages?: { type?: string; quantity?: number }[] }[];
}
export interface DuffelOffer {
  total_amount?: string;
  total_currency?: string;
  owner?: { name?: string; iata_code?: string };
  slices?: { duration?: string | null; segments?: DuffelSegment[] }[];
}

/** "PT13H05M" / "P1DT2H" -> minutes. */
export function isoMinutes(d: string | null | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d ?? "");
  if (!m) return null;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export function offerToOption(offer: DuffelOffer, query: FlightSearchQuery, fareName: string, rate: number, pct: number): FlightOption | null {
  const slice = offer.slices?.[0];
  const segs = slice?.segments ?? [];
  if (segs.length === 0) return null;
  const amount = Number(offer.total_amount);
  if (!(amount > 0)) return null;
  const first = segs[0];
  const last = segs[segs.length - 1];
  // Local times without an offset: "2026-12-28T10:25:00".
  if (first.departing_at?.slice(0, 10) !== query.date) return null;
  const departure = first.departing_at.slice(11, 16);
  if (!/^\d{2}:\d{2}$/.test(departure)) return null;

  const airline = offer.owner?.name?.trim() || first.marketing_carrier?.name?.trim() || "International";
  const flightNumbers = segs
    .map((s) => (s.marketing_carrier?.iata_code && s.marketing_carrier_flight_number ? `${s.marketing_carrier.iata_code}${s.marketing_carrier_flight_number}` : null))
    .filter((n): n is string => !!n);
  const stops = segs.slice(0, -1).map((s) => s.destination?.iata_code).filter((c): c is string => !!c);
  const checked = first.passengers?.[0]?.baggages?.find((b) => b.type === "checked")?.quantity;

  let fare = Math.round(amount * rate * (1 + pct / 100));
  if (/air peace/i.test(airline)) fare = roundAirPeaceFare(fare);

  return {
    airline,
    flightNumber: flightNumbers.join(" / ") || null,
    departureTime: departure,
    arrivalTime: last.arriving_at?.slice(11, 16) ?? null,
    date: query.date,
    durationMinutes: isoMinutes(slice?.duration),
    fare,
    currency: "NGN",
    seatStatus: stops.length === 0 ? null : `${stops.length} stop${stops.length > 1 ? "s" : ""} via ${stops.join(", ")}`,
    fareClasses: [
      {
        name: fareName,
        fare,
        currency: "NGN",
        soldOut: false,
        seatsLeft: null,
        refundPolicy: null,
        baggage: typeof checked === "number" ? (checked > 0 ? `${checked} checked bag${checked > 1 ? "s" : ""}` : "No checked bag") : null,
      },
    ],
    raw: `Duffel ${flightNumbers.join("/")} ${departure} ${offer.total_amount} ${offer.total_currency}`,
  };
}

async function searchCabin(query: FlightSearchQuery, cabinKey: string, pct: number, fetchImpl: typeof fetch): Promise<FlightOption[]> {
  const cfg = CABINS[cabinKey] ?? CABINS.Economy;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchImpl(API, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${process.env.DUFFEL_ACCESS_TOKEN!.trim()}`,
        "Duffel-Version": "v2",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          slices: [{ origin: query.origin, destination: query.destination, departure_date: query.date }],
          passengers: [{ type: "adult" }],
          cabin_class: cfg.cabin,
          max_connections: 1,
        },
      }),
    });
  } finally {
    clearTimeout(timer);
  }
  const body = (await res.json().catch(() => null)) as { data?: { offers?: DuffelOffer[] }; errors?: { title?: string; message?: string }[] } | null;
  if (!res.ok) {
    const why = body?.errors?.map((e) => e.message || e.title).filter(Boolean).join("; ") || `HTTP ${res.status}`;
    throw new Error(`Duffel search failed: ${why}`);
  }
  const offers = body?.data?.offers ?? [];
  if (offers.length === 0) {
    console.log(`[duffel ${cfg.name}] ${query.origin}->${query.destination} ${query.date}: 0 offers`);
    return [];
  }
  const rate = await ngnRate(offers[0].total_currency ?? "USD", fetchImpl);
  const options = offers.map((o) => offerToOption(o, query, cfg.name, rate, pct)).filter((o): o is FlightOption => o !== null);
  console.log(`[duffel ${cfg.name}] ${query.origin}->${query.destination} ${query.date}: ${offers.length} offers, ${options.length} priced (1 ${offers[0].total_currency} = ₦${rate})`);
  return shortlist(options, query.airlineHint);
}

function internationalMarkup(): number {
  const raw = process.env.INTERNATIONAL_MARKUP_PERCENT;
  const n = raw != null && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : markupPercent();
}

export async function searchDuffel(query: FlightSearchQuery, fetchImpl: typeof fetch = fetch): Promise<FlightSearchResult> {
  if (!duffelConfigured()) throw new Error("Duffel isn't set up (DUFFEL_ACCESS_TOKEN missing)");
  const pct = internationalMarkup();
  const cabins = query.cabins && query.cabins.length > 0 ? query.cabins : ["Economy"];
  const settled = await Promise.allSettled(cabins.map((c) => searchCabin(query, c, pct, fetchImpl)));
  const options = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  const errors = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected").map((s) => String(s.reason?.message ?? s.reason));
  if (options.length === 0 && errors.length > 0) throw new Error(errors[0]);
  return { query, options, searchedAt: new Date().toISOString() };
}
