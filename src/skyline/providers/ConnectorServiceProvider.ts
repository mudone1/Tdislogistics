import type { FlightSearchResult } from "@/modules/travel-assistant/core/types";
import { liveAirlinesForRoute } from "@/skyline/lib/airlines";
import { normaliseFlightOption } from "@/skyline/features/results/normalise";
import type { AirlineResult, FlightProvider, LegQuery } from "./FlightProvider";

// Live fares from the TDIS connector service: the same flight search
// module, endpoint, airline list, timeout and retry the WhatsApp bot uses
// (ConversationOrchestrator.ts → searchAllAirlines / callSearch), so a
// Skyline quote matches the bot's quote for the same route and date.
const AIRLINE_TIMEOUT_MS = 38_000; // bot's SEARCH_ONLY_AIRLINE_TIMEOUT_MS
const RETRY_DELAY_MS = 1_500;
const NOT_FLYING = /doesn'?t fly|no flight scheduled|no flights? (found|available)/i;

export class ConnectorServiceProvider implements FlightProvider {
  readonly name = "connector";

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  airlinesFor(leg: LegQuery): string[] {
    return liveAirlinesForRoute(leg.origin, leg.destination);
  }

  async searchAirline(airlineKey: string, leg: LegQuery, signal?: AbortSignal): Promise<AirlineResult> {
    const first = await this.callOnce(airlineKey, leg, signal);
    // One retry for a real failure (not "doesn't fly this route"), as the bot does.
    if (first.ok || NOT_FLYING.test(first.message) || signal?.aborted) return first;
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    return this.callOnce(airlineKey, leg, signal);
  }

  private async callOnce(airlineKey: string, leg: LegQuery, outer?: AbortSignal): Promise<AirlineResult> {
    const timeout = AbortSignal.timeout(AIRLINE_TIMEOUT_MS);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    try {
      const res = await fetch(`${this.baseUrl}/internal/travel-assistant/search`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-api-key": this.apiKey },
        body: JSON.stringify({ origin: leg.origin, destination: leg.destination, date: leg.date, airline: airlineKey }),
        cache: "no-store",
        signal,
      });
      let data: (FlightSearchResult & { error?: string }) | null = null;
      try {
        data = await res.json();
      } catch {
        return { airlineKey, ok: false, message: `HTTP ${res.status}: not JSON` };
      }
      if (!data || data.error || !res.ok) return { airlineKey, ok: false, message: data?.error ?? `HTTP ${res.status}` };
      const offers = data.options.flatMap((o) => normaliseFlightOption(o, { ...leg, airlineKey, provider: this.name }));
      return { airlineKey, ok: true, offers };
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      return { airlineKey, ok: false, message: timedOut ? `timed out after ${AIRLINE_TIMEOUT_MS / 1000}s` : String(err) };
    }
  }
}

export function isNotFlyingMessage(message: string): boolean {
  return NOT_FLYING.test(message);
}
