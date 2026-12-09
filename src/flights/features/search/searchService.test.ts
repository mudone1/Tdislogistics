import { describe, expect, it, vi } from "vitest";
import { searchLeg } from "./searchService";
import type { SearchStreamEvent } from "@/flights/features/results/model";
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
    await searchLeg(p, "out", leg, (e) => events.push(e));
    expect(events[0]).toMatchObject({ type: "start", leg: "out", airlines: ["ENUGU", "RANO", "XEJET"] });
    expect(events.at(-1)).toEqual({ type: "done", leg: "out" });
    const byAirline = Object.fromEntries(events.filter((e) => "airlineKey" in e).map((e) => [(e as { airlineKey: string }).airlineKey, e.type]));
    // "doesn't fly" is an empty answer, not an error
    expect(byAirline).toEqual({ ENUGU: "airline", RANO: "airline", XEJET: "airline-error" });
  });

  it("lists airlines that can only quote on request for the route", async () => {
    const events: SearchStreamEvent[] = [];
    await searchLeg(fakeProvider({}), "out", leg, (e) => events.push(e));
    const start = events[0] as Extract<SearchStreamEvent, { type: "start" }>;
    expect(start.onRequest.map((a) => a.airline)).toEqual(expect.arrayContaining(["Air Peace", "Arik Air"]));
  });

  it("caches successful answers, not failures", async () => {
    const p = fakeProvider({
      ENUGU: { airlineKey: "ENUGU", ok: true, offers: [] },
      XEJET: { airlineKey: "XEJET", ok: false, message: "HTTP 502" },
    }, "cache-test");
    const l = { ...leg, date: "2030-02-02" };
    await searchLeg(p, "out", l, () => {});
    await searchLeg(p, "out", l, () => {});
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
    await searchLeg(fakeProvider({ AIRPEACE: { airlineKey: "AIRPEACE", ok: true, offers: [] } }), "out", leg, (e) => events.push(e));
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
    await searchLeg(p, "out", { ...leg, date: "2030-03-03" }, (e) => events.push(e));
    expect(events.find((e) => "airlineKey" in e && e.airlineKey === "RANO")?.type).toBe("airline-error");
    expect(events.at(-1)?.type).toBe("done");
  });
});
