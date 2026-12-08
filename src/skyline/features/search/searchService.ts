import { onRequestAirlinesForRoute } from "@/skyline/lib/airlines";
import { TtlCache } from "@/skyline/lib/ttlCache";
import type { LegKey, SearchStreamEvent } from "@/skyline/features/results/model";
import type { AirlineResult, FlightProvider, LegQuery } from "@/skyline/providers/FlightProvider";
import { isNotFlyingMessage } from "@/skyline/providers/ConnectorServiceProvider";

// Searches every airline for one leg at the same time and emits each
// airline's result as soon as it arrives. Passenger counts are NOT part of
// the search: fares are per adult and the pricing engine multiplies later,
// so one cached search serves every party size.
const cache = new TtlCache<AirlineResult>(5 * 60 * 1000);

export async function searchLeg(
  provider: FlightProvider,
  legKey: LegKey,
  leg: LegQuery,
  emit: (e: SearchStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const airlines = provider.airlinesFor(leg);
  const onRequest = onRequestAirlinesForRoute(leg.origin, leg.destination).map((a) => ({ airlineKey: a.key, airline: a.name }));
  emit({ type: "start", leg: legKey, airlines, onRequest });

  await Promise.all(
    airlines.map(async (airlineKey) => {
      const key = `${provider.name}|${airlineKey}|${leg.origin}|${leg.destination}|${leg.date}`;
      let result = cache.get(key);
      if (!result) {
        result = await provider.searchAirline(airlineKey, leg, signal);
        // "Doesn't fly this route" is an answer, not a failure.
        if (!result.ok && isNotFlyingMessage(result.message)) result = { airlineKey, ok: true, offers: [] };
        if (result.ok) cache.set(key, result);
      }
      if (signal?.aborted) return;
      if (result.ok) emit({ type: "airline", leg: legKey, airlineKey, offers: result.offers });
      else {
        console.warn(`[skyline/search] ${airlineKey} ${leg.origin}-${leg.destination} ${leg.date}: ${result.message}`);
        emit({ type: "airline-error", leg: legKey, airlineKey, message: "unavailable" });
      }
    })
  );
  if (!signal?.aborted) emit({ type: "done", leg: legKey });
}
