import type { FareClassOption, FlightOption } from "@/modules/travel-assistant/core/types";
import { shortCabinClass } from "@/modules/travel-assistant/formatting/formatFlightResults";
import { timeToMinutes } from "@/flights/lib/dates";
import type { Cabin, FlightOffer } from "./model";

// Turns one connector FlightOption into flight offers, using the same fare
// rule as the WhatsApp bot (formatFlightResults.ts → cabinBucketsForFlight):
// one offer per cabin, priced at that cabin's cheapest fare class that is
// not sold out. A departure with every class sold out produces nothing.
// This is what keeps a /flights quote equal to the bot's quote.
export function normaliseFlightOption(
  option: FlightOption,
  ctx: { airlineKey: string; origin: string; destination: string; date: string; provider: string }
): FlightOffer[] {
  if (timeToMinutes(option.departureTime) == null) return [];
  const available = option.fareClasses.filter((c) => !c.soldOut && c.fare != null && c.fare > 0);
  const byCabin = new Map<Cabin, FareClassOption>();
  for (const fc of available) {
    const cabin = shortCabinClass(fc.name) as Cabin;
    const cur = byCabin.get(cabin);
    if (!cur || (fc.fare as number) < (cur.fare as number)) byCabin.set(cabin, fc);
  }

  const { stops, via } = parseStops(option.seatStatus);
  const arrival = option.arrivalTime && timeToMinutes(option.arrivalTime) != null ? option.arrivalTime : null;
  const duration = option.durationMinutes ?? durationFromTimes(option.departureTime, arrival);

  return [...byCabin.entries()]
    .sort((a, b) => (a[1].fare as number) - (b[1].fare as number))
    .map(([cabin, fc]) => {
      const fare = Math.round(fc.fare as number);
      const nextFare =
        fc.seatsLeft != null && fc.seatsLeft <= 2
          ? option.fareClasses
              .filter((c) => !c.soldOut && c.fare != null && (c.fare as number) > fare && shortCabinClass(c.name) === cabin)
              .map((c) => Math.round(c.fare as number))
              .sort((a, b) => a - b)[0] ?? null
          : null;
      return {
        id: [ctx.airlineKey, ctx.origin, ctx.destination, ctx.date, option.flightNumber ?? option.departureTime, cabin].join("|"),
        provider: ctx.provider,
        airlineKey: ctx.airlineKey,
        airline: option.airline,
        flightNumber: option.flightNumber,
        origin: ctx.origin,
        destination: ctx.destination,
        date: ctx.date,
        departure: option.departureTime,
        arrival,
        durationMinutes: duration,
        stops,
        via,
        cabin,
        fareClass: fc.name,
        fare,
        currency: fc.currency || option.currency || "NGN",
        seatsLeft: fc.seatsLeft,
        nextFare,
        baggage: stripExcess(fc.baggage),
        refundPolicy: fc.refundPolicy,
      } satisfies FlightOffer;
    });
}

// International results describe stops in seatStatus ("Non-stop",
// "1 stop via ADD"). Domestic searchers don't report stops: null.
export function parseStops(seatStatus: string | null): { stops: number | null; via: string | null } {
  if (!seatStatus) return { stops: null, via: null };
  if (/non-?stop|direct/i.test(seatStatus)) return { stops: 0, via: null };
  const m = seatStatus.match(/(\d+)\s+stops?(?:\s+via\s+(.+))?/i);
  return m ? { stops: Number(m[1]), via: m[2]?.trim() ?? null } : { stops: null, via: null };
}

function durationFromTimes(dep: string, arr: string | null): number | null {
  const a = timeToMinutes(dep), b = timeToMinutes(arr);
  if (a == null || b == null) return null;
  return b >= a ? b - a : b + 24 * 60 - a;
}

// Same rule as the bot's quote image: drop the "Excess: ..." clause.
export function stripExcess(baggage: string | null): string | null {
  if (!baggage) return null;
  const kept = baggage.split("|").map((s) => s.trim()).filter((s) => s && !/excess/i.test(s));
  return kept.length ? kept.join(" · ") : null;
}
