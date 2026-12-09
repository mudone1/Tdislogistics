import type { FlightOffer } from "@/flights/features/results/model";

export interface LegQuery {
  origin: string;
  destination: string;
  date: string;
}

export type AirlineResult =
  | { airlineKey: string; ok: true; offers: FlightOffer[] }
  | { airlineKey: string; ok: false; message: string };

// A source of flight fares for one leg. It searches the given airlines and
// reports each airline's result through onResult as soon as that airline
// answers, so the page can show fares while slower airlines are still
// searching. New fare sources are added as providers, without touching pages.
export interface FlightProvider {
  readonly name: string;
  airlinesFor(leg: LegQuery): string[];
  searchAirlines(
    airlineKeys: string[],
    leg: LegQuery,
    onResult: (result: AirlineResult) => void,
    signal?: AbortSignal
  ): Promise<void>;
}
