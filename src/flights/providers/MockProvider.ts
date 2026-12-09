import type { FlightOption } from "@/modules/travel-assistant/core/types";
import { airlinesToQuery } from "@/modules/travel-assistant/search/quoteSearch";
import { AIRLINE_NAMES } from "@/flights/lib/airlines";
import { normaliseFlightOption } from "@/flights/features/results/normalise";
import type { AirlineResult, FlightProvider, LegQuery } from "./FlightProvider";

// SAMPLE fares for local development, tests and demos. Shaped like real
// connector output and run through the same normaliser, so the UI and
// pricing are exercised exactly as in production. Never enabled on the
// live site (see providers/index.ts).
function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909);
    return ((s ^= s >>> 16) >>> 0) / 4294967296;
  };
}
const pad = (n: number) => String(n).padStart(2, "0");
const INTERNATIONAL_SAMPLE = ["Ethiopian", "Kenya Airways", "Emirates", "Qatar Airways", "Air Peace", "Royal Air Maroc", "Turkish Airlines", "EgyptAir"];
const IATA: Record<string, string> = { GOOGLEFLIGHTS: "ET", Ethiopian: "ET", "Kenya Airways": "KQ", Emirates: "EK", "Qatar Airways": "QR", "Air Peace": "P4", "Royal Air Maroc": "AT", "Turkish Airlines": "TK", EgyptAir: "MS", ENUGU: "EA", UNITED: "UN", XEJET: "XE", RANO: "RN", VALUEJET: "VK", OVERLAND: "OF", TRAVELATAL: "ET", AIRPEACE: "P4", IBOM: "QI", ARIK: "W3", AERO: "N2" };

export class MockProvider implements FlightProvider {
  readonly name = "mock";
  constructor(private readonly delayScale = 1) {}

  airlinesFor(leg: LegQuery): string[] {
    // Same airline list as the live search.
    return [...airlinesToQuery(null, leg.origin, leg.destination, true)];
  }

  async searchAirlines(airlineKeys: string[], leg: LegQuery, onResult: (r: AirlineResult) => void, signal?: AbortSignal): Promise<void> {
    await Promise.all(airlineKeys.map(async (k) => { const r = await this.searchAirline(k, leg); if (!signal?.aborted) onResult(r); }));
  }

  async searchAirline(airlineKey: string, leg: LegQuery): Promise<AirlineResult> {
    const r = rng(hash(airlineKey + leg.origin + leg.destination + leg.date));
    await new Promise((res) => setTimeout(res, (400 + r() * 2600) * this.delayScale));
    const international = airlineKey === "GOOGLEFLIGHTS" || airlineKey === "TRAVELATAL";
    if (airlineKey === "ARIK" || airlineKey === "OVERLAND") return r() > 0.5 ? { airlineKey, ok: true, offers: [] } : { airlineKey, ok: false, message: "doesn't fly this route (not listed on FlyBro)" };
    if (!international && r() > 0.75) return { airlineKey, ok: false, message: "doesn't fly this route" };
    if (r() < 0.06) return { airlineKey, ok: false, message: "timed out after 38s" };

    const n = international ? 6 : 1 + Math.floor(r() * 3);
    const names = international ? [...INTERNATIONAL_SAMPLE].sort(() => r() - 0.5).slice(0, 5) : [];
    const base = 55 + (hash(leg.origin + leg.destination) % 45);
    const options: FlightOption[] = [];
    for (let i = 0; i < n; i++) {
      const dep = (6 + Math.floor(r() * 13)) * 60 + [0, 15, 30, 45][Math.floor(r() * 4)]!;
      const dur = international ? 300 + Math.floor(r() * 600) : base + Math.floor(r() * 15);
      const promo = Math.round(((international ? 600000 : 60000) + r() * (international ? 900000 : 110000)) / 500) * 500;
      const name = international ? names[i % names.length]! : AIRLINE_NAMES[airlineKey] ?? airlineKey;
      const seats = r() < 0.5 ? 1 + Math.floor(r() * 8) : null;
      const time = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
      options.push({
        airline: name,
        flightNumber: `${IATA[international ? name : airlineKey] ?? "XX"} ${100 + Math.floor(r() * 800)}`,
        departureTime: time(dep),
        arrivalTime: time(dep + dur),
        date: leg.date,
        durationMinutes: dur,
        fare: promo,
        currency: "NGN",
        seatStatus: null,
        raw: "sample",
        fareClasses: [
          { name: "Economy Promo", fare: promo, currency: "NGN", soldOut: r() < 0.2, seatsLeft: seats, refundPolicy: "Non-refundable · change fee applies", baggage: "20kg Checked | 7kg Cabin | Excess: N1,000/kg" },
          { name: "Economy Saver", fare: promo + 12000, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: "Refundable with fee", baggage: "20kg Checked | 7kg Cabin" },
          ...(r() < 0.3 ? [{ name: "Business Flex", fare: promo + 140000, currency: "NGN", soldOut: false, seatsLeft: 4, refundPolicy: "Fully refundable · free change", baggage: "30kg Checked | 10kg Cabin" }] : []),
        ],
      });
    }
    return { airlineKey, ok: true, offers: options.flatMap((o) => normaliseFlightOption(o, { ...leg, airlineKey, provider: this.name })) };
  }
}
