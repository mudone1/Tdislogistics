import { AIRLINE_NAMES, airlineChoice, isRouteCheckOnly, offerMatchesAny, onRequestAirlinesForRoute } from "@/flights/lib/airlines";
import { isInternationalRoute } from "@/flights/lib/airports";
import { TtlCache } from "@/flights/lib/ttlCache";
import type { LegKey, SearchStreamEvent } from "@/flights/features/results/model";
import type { AirlineResult, FlightProvider, LegQuery } from "@/flights/providers/FlightProvider";

// Searches the airlines for one leg and emits each airline's result as soon
// as it arrives. Passenger counts are NOT part of the search: fares are per
// adult and the pricing engine multiplies later, so one cached search serves
// every party size. Airlines answered in the last 5 minutes come from the
// cache; only the rest are searched.
const cache = new TtlCache<AirlineResult>(5 * 60 * 1000);
const NOT_FLYING = /doesn'?t fly|no flight scheduled|no flights? (found|available)/i;
/** Connector keys of the bot's international search. */
const INTERNATIONAL_KEYS = new Set(["GOOGLEFLIGHTS", "TRAVELATAL"]);

export function isNotFlyingMessage(message: string): boolean {
  return NOT_FLYING.test(message);
}

export interface AirlinePlan {
  /** Connector keys to search. */
  keys: string[];
  /** All the route's airlines (chosen or not), for the "on request" list. */
  routeKeys: string[];
  /** Names for the international search, so it keeps the chosen airlines. */
  hint?: string;
}

// Which connector searches a leg needs. No airline chosen: the bot's full
// list for the route. Airlines chosen: only their own searches, plus the
// international search on international routes (it covers every airline
// there but Air Peace, which has its own). Its results are then kept to the chosen
// airlines by name; nothing from another airline is ever shown.
export function planAirlines(provider: FlightProvider, leg: LegQuery, chosen: string[]): AirlinePlan {
  const routeKeys = provider.airlinesFor(leg);
  if (chosen.length === 0) return { keys: routeKeys, routeKeys };
  const choices = chosen.map(airlineChoice).filter((c) => c != null);
  const own = new Set(choices.map((c) => c.key).filter(Boolean));
  const international = isInternationalRoute(leg.origin, leg.destination);
  const keys = routeKeys.filter((k) => own.has(k) || (international && INTERNATIONAL_KEYS.has(k)));
  const hint = international ? [...new Set(choices.flatMap((c) => [c.name, ...c.match]))].join(", ") : undefined;
  return { keys, routeKeys, hint };
}

export async function searchLeg(
  provider: FlightProvider,
  legKey: LegKey,
  leg: LegQuery,
  emit: (e: SearchStreamEvent) => void,
  signal?: AbortSignal,
  chosen: string[] = []
): Promise<void> {
  const { keys: airlines, routeKeys, hint } = planAirlines(provider, leg, chosen);
  const searched = new Set(routeKeys);
  const wanted = (key: string) => chosen.length === 0 || chosen.includes(key);
  const onRequest = onRequestAirlinesForRoute(leg.origin, leg.destination)
    .filter((a) => !searched.has(a.key) && wanted(a.key))
    .map((a) => ({ airlineKey: a.key, airline: a.name }));
  emit({ type: "start", leg: legKey, airlines, onRequest });

  const keyFor = (airlineKey: string) =>
    `${provider.name}|${airlineKey}|${leg.origin}|${leg.destination}|${leg.date}${INTERNATIONAL_KEYS.has(airlineKey) && hint ? `|${hint}` : ""}`;
  const send = (result: AirlineResult) => {
    if (signal?.aborted) return;
    if (result.ok) {
      const offers = chosen.length ? result.offers.filter((o) => offerMatchesAny(o, chosen)) : result.offers;
      emit({ type: "airline", leg: legKey, airlineKey: result.airlineKey, offers });
      if (result.onRequest && wanted(result.airlineKey)) {
        emit({ type: "on-request", leg: legKey, airline: { airlineKey: result.airlineKey, airline: AIRLINE_NAMES[result.airlineKey] ?? result.airlineKey } });
      }
    } else {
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
        // "Doesn't fly this route" is an answer, not a failure. Arik and
        // Overland are only a route check: flying it means "fare on request".
        const result: AirlineResult =
          !raw.ok && isNotFlyingMessage(raw.message)
            ? { airlineKey: raw.airlineKey, ok: true, offers: [] }
            : raw.ok && isRouteCheckOnly(raw.airlineKey)
              ? { ...raw, offers: [], onRequest: true }
              : raw;
        if (result.ok) cache.set(keyFor(result.airlineKey), result);
        send(result);
      },
      signal,
      { airlineHint: hint }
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
