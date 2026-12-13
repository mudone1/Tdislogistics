import { airlinesToQuery, searchAllAirlines } from "@/modules/travel-assistant/search/quoteSearch";
import type { CabinBucket } from "@/modules/travel-assistant/formatting/formatFlightResults";
import { normaliseFlightOption } from "@/flights/features/results/normalise";
import type { AirlineResult, FlightProvider, LegQuery, SearchOptions } from "./FlightProvider";

// Live fares from the TDIS quote search: the very code the WhatsApp bot runs
// for a quote (search/quoteSearch.ts). Same airline list for the route (with
// Air Peace, Aero and Ibom through FlyBro and Arik/Overland route checks on
// domestic routes, and the international search on international routes),
// same timeouts, same single retry. The site lists every cabin (Economy
// first, higher cabins tagged), so it asks for all three, as the bot does
// when a customer asks for them; the Economy fares match the bot's default
// quote for the same route and date.
const ALL_CABINS: CabinBucket[] = ["Economy", "Premium Eco", "Business"];
// Every airline must have answered by this long after the search started;
// inside the search route's 180s maxDuration.
const SEARCH_DEADLINE_MS = 165_000;

export class TdisSearchProvider implements FlightProvider {
  readonly name = "connector";

  airlinesFor(leg: LegQuery): string[] {
    return [...airlinesToQuery(null, leg.origin, leg.destination, true)];
  }

  async searchAirlines(
    airlineKeys: string[],
    leg: LegQuery,
    onResult: (result: AirlineResult) => void,
    signal?: AbortSignal,
    options: SearchOptions = {}
  ): Promise<void> {
    if (airlineKeys.length === 0) return;
    // retryFailures = true: the bot's search-only settings (longer timeout, one retry).
    // deadlineAt: the same per-airline waits as the WhatsApp quote, so Air
    // Peace / Ibom / Arik / Aero (FlyBro, up to ~110s on a cold route) show
    // fares instead of a link. Fast airlines still appear as they answer.
    await searchAllAirlines(airlineKeys, leg.origin, leg.destination, leg.date, true, ALL_CABINS, {
      deadlineAt: Date.now() + SEARCH_DEADLINE_MS,
      airlineHint: options.airlineHint,
      onAirline: (airlineKey, result) => {
        if (signal?.aborted) return;
        if (result.error) return onResult({ airlineKey, ok: false, message: result.error });
        const offers = result.options.flatMap((o) => normaliseFlightOption(o, { ...leg, airlineKey, provider: this.name }));
        onResult({ airlineKey, ok: true, offers });
      },
    });
  }
}
