import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AirlineResult } from "./FlightProvider";

// The live provider runs the bot's own quote search (quoteSearch.ts). Here the
// connector service is replaced by a fake fetch, so the whole path (airline
// list, per-airline streaming, retry, cabin filter, normalising) is exercised
// without the network.
const option = (airline: string, flightNumber: string) => ({
  airline, flightNumber, departureTime: "08:00", arrivalTime: "09:10", date: "2030-01-10",
  durationMinutes: 70, fare: 95000, currency: "NGN", seatStatus: null, raw: "",
  fareClasses: [
    { name: "Economy Promo", fare: 95000, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null },
    { name: "Business Flex", fare: 240000, currency: "NGN", soldOut: false, seatsLeft: null, refundPolicy: null, baggage: null },
  ],
});

let calls: string[] = [];
beforeEach(() => {
  calls = [];
  vi.resetModules();
  vi.stubEnv("CONNECTOR_SERVICE_URL", "https://connector.test");
  vi.stubEnv("CONNECTOR_SERVICE_API_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { airline: string; origin: string; destination: string; date: string };
    calls.push(body.airline);
    expect(url).toBe("https://connector.test/internal/travel-assistant/search");
    expect((init.headers as Record<string, string>)["x-internal-api-key"]).toBe("test-key");
    const query = { origin: body.origin, destination: body.destination, date: body.date };
    if (body.airline === "RANO") return Response.json({ query, options: [], searchedAt: "", error: "Rano Air doesn't fly ABV-LOS" });
    if (body.airline === "XEJET") return new Response("Bad gateway", { status: 502 });
    return Response.json({ query, options: [option(body.airline, `${body.airline.slice(0, 2)} 101`)], searchedAt: "" });
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TdisSearchProvider (the bot's quote search)", () => {
  it("streams every airline's answer through the shared search", async () => {
    const { TdisSearchProvider } = await import("./TdisSearchProvider");
    const p = new TdisSearchProvider();
    const leg = { origin: "ABV", destination: "LOS", date: "2030-01-10" };
    const airlines = p.airlinesFor(leg);
    const results: AirlineResult[] = [];
    await p.searchAirlines(airlines, leg, (r) => results.push(r));

    expect(results.map((r) => r.airlineKey).sort()).toEqual([...airlines].sort());
    const byKey = Object.fromEntries(results.map((r) => [r.airlineKey, r]));
    // Offers are normalised per cabin: Economy and Business both shown.
    const enugu = byKey.ENUGU!;
    expect(enugu.ok && enugu.offers.map((o) => [o.cabin, o.fare])).toEqual([["Economy", 95000], ["Business", 240000]]);
    expect(byKey.RANO).toMatchObject({ ok: false, message: expect.stringMatching(/doesn't fly/) });
    expect(byKey.XEJET).toMatchObject({ ok: false });
    // The bot's single retry: XEJET failed fast, so it was tried twice; "doesn't fly" was not retried.
    expect(calls.filter((a) => a === "XEJET")).toHaveLength(2);
    expect(calls.filter((a) => a === "RANO")).toHaveLength(1);
  });

  it("searches only the airlines it is given (the rest come from the cache)", async () => {
    const { TdisSearchProvider } = await import("./TdisSearchProvider");
    const results: AirlineResult[] = [];
    await new TdisSearchProvider().searchAirlines(["ENUGU"], { origin: "ABV", destination: "LOS", date: "2030-01-10" }, (r) => results.push(r));
    expect(calls).toEqual(["ENUGU"]);
    expect(results).toHaveLength(1);
  });
});
