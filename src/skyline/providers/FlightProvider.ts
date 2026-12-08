import type { FlightOffer } from "@/skyline/features/results/model";

export interface LegQuery {
  origin: string;
  destination: string;
  date: string;
}

export type AirlineResult =
  | { airlineKey: string; ok: true; offers: FlightOffer[] }
  | { airlineKey: string; ok: false; message: string };

// A source of flight fares. Each call searches one airline for one leg,
// so results can be streamed to the customer as each airline answers.
// New airline integrations are added as providers, without touching pages.
export interface FlightProvider {
  readonly name: string;
  airlinesFor(leg: LegQuery): string[];
  searchAirline(airlineKey: string, leg: LegQuery, signal?: AbortSignal): Promise<AirlineResult>;
}
