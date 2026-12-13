import { isKnownAirport } from "@/flights/lib/airports";
import { addDays, fromISODate, isISODate, startOfToday } from "@/flights/lib/dates";
import { RateLimiter } from "@/flights/lib/rateLimit";
import { searchLeg } from "@/flights/features/search/searchService";
import { MAX_LEGS } from "@/flights/features/search/model";
import { airlineChoice } from "@/flights/lib/airlines";
import type { LegKey, SearchStreamEvent } from "@/flights/features/results/model";
import { getFlightProvider, ProviderConfigError } from "@/flights/providers";

// POST /api/flights/search  { legs: [{ leg: 0, origin, destination, date }, ...], airlines?: ["AIRPEACE", ...] }
// One leg per flight of the journey (one-way 1, round trip 2, multi-city up to MAX_LEGS);
// airlines = the airlines the customer chose (empty: every airline for the route).
// → application/x-ndjson, one SearchStreamEvent per line, as airlines answer.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Was 60. Raised with TdisSearchProvider's SEARCH_DEADLINE_MS (165s) so
// FlyBro airlines (Air Peace / Ibom / Arik / Aero) have time to answer.
export const maxDuration = 180;

const limiter = new RateLimiter(Number(process.env.TDIS_FLIGHTS_SEARCH_RATE_LIMIT) || 20, 10 * 60 * 1000);

interface LegInput { leg: LegKey; origin: string; destination: string; date: string }

function parseLegs(body: unknown): LegInput[] | string {
  const legs = (body as { legs?: unknown })?.legs;
  if (!Array.isArray(legs) || legs.length < 1 || legs.length > MAX_LEGS) return `Send between 1 and ${MAX_LEGS} legs.`;
  // Allow yesterday's date too: a visitor in another timezone may still be "today".
  const earliest = addDays(startOfToday(), -1);
  const out: LegInput[] = [];
  for (const l of legs as Record<string, unknown>[]) {
    const leg = Number.isInteger(l.leg) && (l.leg as number) >= 0 && (l.leg as number) < MAX_LEGS ? (l.leg as number) : null;
    const origin = String(l.origin ?? "").toUpperCase();
    const destination = String(l.destination ?? "").toUpperCase();
    const date = String(l.date ?? "");
    if (leg == null || out.some((o) => o.leg === leg) || !isKnownAirport(origin) || !isKnownAirport(destination) || origin === destination) return "Invalid route.";
    if (!isISODate(date) || fromISODate(date) < earliest || fromISODate(date) > addDays(startOfToday(), 366)) return "Invalid date.";
    out.push({ leg, origin, destination, date });
  }
  return out;
}

function parseAirlines(body: unknown): string[] | string {
  const raw = (body as { airlines?: unknown })?.airlines;
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 12) return "Invalid airlines.";
  const ids = [...new Set(raw.map((a) => String(a).toUpperCase()))];
  return ids.every((id) => airlineChoice(id)) ? ids : "Unknown airline.";
}

export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  const legs = parseLegs(body);
  if (typeof legs === "string") return Response.json({ error: legs }, { status: 400 });
  const airlines = parseAirlines(body);
  if (typeof airlines === "string") return Response.json({ error: airlines }, { status: 400 });

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || req.headers.get("x-real-ip") || "local";
  if (!limiter.take(ip, legs.length)) {
    return Response.json({ error: "Too many searches. Please wait a few minutes and try again." }, { status: 429 });
  }

  let provider;
  try {
    provider = getFlightProvider();
  } catch (err) {
    console.error("[flights/search] provider config:", err);
    const msg = err instanceof ProviderConfigError ? "Flight search is not configured yet." : "Flight search is unavailable.";
    return Response.json({ error: msg }, { status: 503 });
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: SearchStreamEvent) => {
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      };
      try {
        await Promise.all(legs.map((l) => searchLeg(provider, l.leg, l, emit, abort.signal, airlines)));
      } catch (err) {
        console.error("[flights/search] failed:", err);
        emit({ type: "error", message: "Search failed. Please try again." });
      } finally {
        try { controller.close(); } catch { /* visitor already left */ }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-flights-source": provider.name },
  });
}
