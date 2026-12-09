import { onRequestAirlinesForRoute } from "@/flights/lib/airlines";
import { TtlCache } from "@/flights/lib/ttlCache";
import type { LegKey, SearchStreamEvent } from "@/flights/features/results/model";
import type { AirlineResult, FlightProvider, LegQuery } from "@/flights/providers/FlightProvider";

// Searches every airline for one leg and emits each airline's result as soon
// as it arrives. Passenger counts are NOT part of the search: fares are per
// adult and the pricing engine multiplies later, so one cached search serves
// every party size. Airlines answered in the last 5 minutes come from the
// cache; only the rest are searched.
const cache = new TtlCache<AirlineResult>(5 * 60 * 1000);
const NOT_FLYING = /doesn'?t fly|no flight scheduled|no flights? (found|available)/i;

export function isNotFlyingMessage(message: string): boolean {
  return NOT_FLYING.test(message);
}

export async function searchLeg(
  provider: FlightProvider,
  legKey: LegKey,
  leg: LegQuery,
  emit: (e: SearchStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const airlines = provider.airlinesFor(leg);
  const live = new Set(airlines);
  const onRequest = onRequestAirlinesForRoute(leg.origin, leg.destination)
    .filter((a) => !live.has(a.key))
    .map((a) => ({ airlineKey: a.key, airline: a.name }));
  emit({ type: "start", leg: legKey, airlines, onRequest });

  const keyFor = (airlineKey: string) => `${provider.name}|${airlineKey}|${leg.origin}|${leg.destination}|${leg.date}`;
  const send = (result: AirlineResult) => {
    if (signal?.aborted) return;
    if (result.ok) emit({ type: "airline", leg: legKey, airlineKey: result.airlineKey, offers: result.offers });
    else {
      console.warn(`[flights/search] ${result.airlineKey} ${leg.origin}-${leg.destination} ${leg.date}: ${result.message}`);
      emit({ type: "airline-error", leg: legKey, airlineKey: result.airlineKey, message: "unavailable" });
    }
  };

  const toSearch: string[] = [];
  for (const airlineKey of airlines) {
    const cached = cache.get(keyFor(airlineKey));
    if (cached) send(cached);
    else toSearch.push(airlineKey);
  }

  const answered = new Set<string>();
  try {
    await provider.searchAirlines(
      toSearch,
      leg,
      (raw) => {
        if (answered.has(raw.airlineKey)) return;
        answered.add(raw.airlineKey);
        // "Doesn't fly this route" is an answer, not a failure.
        const result: AirlineResult =
          !raw.ok && isNotFlyingMessage(raw.message) ? { airlineKey: raw.airlineKey, ok: true, offers: [] } : raw;
        if (result.ok) cache.set(keyFor(result.airlineKey), result);
        send(result);
      },
      signal
    );
  } catch (err) {
    console.error(`[flights/search] ${leg.origin}-${leg.destination} ${leg.date} search threw:`, err);
  }
  // Any airline the provider never reported counts as unavailable.
  for (const airlineKey of toSearch) {
    if (!answered.has(airlineKey)) send({ airlineKey, ok: false, message: "no answer" });
  }
  if (!signal?.aborted) emit({ type: "done", leg: legKey });
}
