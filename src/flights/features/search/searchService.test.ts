import { describe, expect, it, vi } from "vitest";
import { searchLeg } from "./searchService";
import type { FlightOffer, SearchStreamEvent } from "@/flights/features/results/model";
import type { AirlineResult, FlightProvider, LegQuery } from "@/flights/providers/FlightProvider";
import { getFlightProvider } from "@/flights/providers";

function fakeProvider(results: Record<string, AirlineResult>, name = "fake"): FlightProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    name, calls,
    airlinesFor: () => Object.keys(results),
    searchAirlines: vi.fn(async (keys: string[], _leg: LegQuery, onResult: (r: AirlineResult) => void) => {
      for (const k of keys) { calls.push(k); onResult(results[k]!); }
    }),
  };
}
const leg: LegQuery = { origin: "ABV", destination: "LOS", date: "2030-01-10" };

describe("searchLeg", () => {
  it("streams start, one event per airline, then done; failures don't stop the rest", async () => {
    const p = fakeProvider({
      ENUGU: { airlineKey: "ENUGU", ok: true, offers: [] },
      RANO: { airlineKey: "RANO", ok: false, message: "Rano Air doesn't fly ABV-LOS" },
      XEJET: { airlineKey: "XEJET", ok: false, message: "timed out after 38s" },
    });
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 0, leg, (e) => events.push(e));
    expect(events[0]).toMatchObject({ type: "start", leg: 0, airlines: ["ENUGU", "RANO", "XEJET"] });
    expect(events.at(-1)).toEqual({ type: "done", leg: 0 });
    const byAirline = Object.fromEntries(events.filter((e) => "airlineKey" in e).map((e) => [(e as { airlineKey: string }).airlineKey, e.type]));
    // "doesn't fly" is an empty answer, not an error
    expect(byAirline).toEqual({ ENUGU: "airline", RANO: "airline", XEJET: "airline-error" });
  });

  it("lists airlines that can only quote on request for the route", async () => {
    const events: SearchStreamEvent[] = [];
    await searchLeg(fakeProvider({}), 0, leg, (e) => events.push(e));
    const start = events[0] as Extract<SearchStreamEvent, { type: "start" }>;
    expect(start.onRequest.map((a) => a.airline)).toEqual(expect.arrayContaining(["Air Peace", "Arik Air"]));
  });

  it("caches successful answers, not failures", async () => {
    const p = fakeProvider({
      ENUGU: { airlineKey: "ENUGU", ok: true, offers: [] },
      XEJET: { airlineKey: "XEJET", ok: false, message: "HTTP 502" },
    }, "cache-test");
    const l = { ...leg, date: "2030-02-02" };
    await searchLeg(p, 0, l, () => {});
    await searchLeg(p, 0, l, () => {});
    expect(p.calls.sort()).toEqual(["ENUGU", "XEJET", "XEJET"]);
  });
});

describe("getFlightProvider", () => {
  it("refuses sample fares in production", () => {
    expect(() => getFlightProvider({ TDIS_FLIGHTS_SOURCE: "mock", VERCEL_ENV: "production" })).toThrow(/not allowed/);
  });
  it("needs connector settings for live fares", () => {
    expect(() => getFlightProvider({})).toThrow(/CONNECTOR_SERVICE_URL/);
    expect(getFlightProvider({ CONNECTOR_SERVICE_URL: "https://x/", CONNECTOR_SERVICE_API_KEY: "k" }).name).toBe("connector");
  });
});

describe("searchLeg with the live airline list", () => {
  it("doesn't list an airline as 'on request' when it is searched live", async () => {
    const events: SearchStreamEvent[] = [];
    await searchLeg(fakeProvider({ AIRPEACE: { airlineKey: "AIRPEACE", ok: true, offers: [] } }), 0, leg, (e) => events.push(e));
    const start = events[0] as Extract<SearchStreamEvent, { type: "start" }>;
    expect(start.onRequest.map((a) => a.airlineKey)).not.toContain("AIRPEACE");
    expect(start.onRequest.map((a) => a.airlineKey)).toContain("ARIK");
  });

  it("marks an airline the provider never answered as unavailable", async () => {
    const p: FlightProvider = {
      name: "silent",
      airlinesFor: () => ["ENUGU", "RANO"],
      searchAirlines: async (_k, _l, onResult) => onResult({ airlineKey: "ENUGU", ok: true, offers: [] }),
    };
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 0, { ...leg, date: "2030-03-03" }, (e) => events.push(e));
    expect(events.find((e) => "airlineKey" in e && e.airlineKey === "RANO")?.type).toBe("airline-error");
    expect(events.at(-1)?.type).toBe("done");
  });
});

describe("searchLeg with airlines the customer chose", () => {
  const offer = (airlineKey: string, airline: string) => ({ id: `${airline}-1`, airlineKey, airline }) as unknown as FlightOffer;
  function recordingProvider(results: Record<string, AirlineResult>, name: string) {
    const seen: { keys: string[]; hint?: string }[] = [];
    const p: FlightProvider = {
      name,
      airlinesFor: () => Object.keys(results),
      searchAirlines: async (keys, _leg, onResult, _signal, options) => {
        seen.push({ keys, hint: options?.airlineHint });
        for (const k of keys) onResult(results[k]!);
      },
    };
    return { p, seen };
  }

  it("domestic: searches only the chosen airlines", async () => {
    const { p, seen } = recordingProvider({
      AIRPEACE: { airlineKey: "AIRPEACE", ok: true, offers: [offer("AIRPEACE", "Air Peace")] },
      UNITED: { airlineKey: "UNITED", ok: true, offers: [offer("UNITED", "United Nigeria")] },
      VALUEJET: { airlineKey: "VALUEJET", ok: true, offers: [offer("VALUEJET", "ValueJet")] },
    }, "chosen-domestic");
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 0, { ...leg, date: "2030-04-04" }, (e) => events.push(e), undefined, ["AIRPEACE", "UNITED"]);
    expect(seen[0]!.keys.sort()).toEqual(["AIRPEACE", "UNITED"]);
    const airlines = events.flatMap((e) => (e.type === "airline" ? e.offers.map((o) => o.airline) : []));
    expect(airlines.sort()).toEqual(["Air Peace", "United Nigeria"]);
  });

  it("international: one international search, kept to the chosen airlines by name", async () => {
    const { p, seen } = recordingProvider({
      UNITED: { airlineKey: "UNITED", ok: true, offers: [] },
      GOOGLEFLIGHTS: { airlineKey: "GOOGLEFLIGHTS", ok: true, offers: [offer("GOOGLEFLIGHTS", "Kenya Airways"), offer("GOOGLEFLIGHTS", "Air Peace"), offer("GOOGLEFLIGHTS", "Emirates")] },
    }, "chosen-intl");
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 1, { origin: "LOS", destination: "LON", date: "2030-04-04" }, (e) => events.push(e), undefined, ["AIRPEACE", "EMIRATES"]);
    expect(seen[0]!.keys).toEqual(["GOOGLEFLIGHTS"]);
    expect(seen[0]!.hint).toContain("Emirates");
    expect(seen[0]!.hint).toContain("Air Peace");
    const airlines = events.flatMap((e) => (e.type === "airline" ? e.offers.map((o) => o.airline) : []));
    expect(airlines.sort()).toEqual(["Air Peace", "Emirates"]);
  });

  it("a chosen airline that isn't on the route is not replaced by another", async () => {
    const { p, seen } = recordingProvider({ ENUGU: { airlineKey: "ENUGU", ok: true, offers: [offer("ENUGU", "Enugu Air")] } }, "chosen-none");
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 0, { ...leg, date: "2030-04-05" }, (e) => events.push(e), undefined, ["EMIRATES"]);
    expect(seen.flatMap((s) => s.keys)).toEqual([]);
    expect(events.some((e) => e.type === "airline" && e.offers.length > 0)).toBe(false);
    expect(events.at(-1)).toEqual({ type: "done", leg: 0 });
  });

  it("Arik/Overland route check: flying the route means 'fare on request'", async () => {
    const { p } = recordingProvider({ ARIK: { airlineKey: "ARIK", ok: true, offers: [] } }, "route-check");
    const events: SearchStreamEvent[] = [];
    await searchLeg(p, 0, { ...leg, date: "2030-04-06" }, (e) => events.push(e));
    expect(events.find((e) => e.type === "on-request")).toEqual({ type: "on-request", leg: 0, airline: { airlineKey: "ARIK", airline: "Arik Air" } });
  });
});
