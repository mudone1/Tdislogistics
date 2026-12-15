import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import { duffelConfigured, isoMinutes, offerToOption, searchDuffel, type DuffelOffer } from "../DuffelSearch";

const query = { origin: "LOS", destination: "CAN", date: "2026-12-28", cabins: ["Economy"] };

const ethiopian: DuffelOffer = {
  total_amount: "812.40",
  total_currency: "USD",
  owner: { name: "Ethiopian Airlines", iata_code: "ET" },
  slices: [
    {
      duration: "PT17H35M",
      segments: [
        {
          departing_at: "2026-12-28T10:25:00",
          arriving_at: "2026-12-28T18:05:00",
          origin: { iata_code: "LOS" },
          destination: { iata_code: "ADD" },
          marketing_carrier: { iata_code: "ET", name: "Ethiopian Airlines" },
          marketing_carrier_flight_number: "900",
          passengers: [{ baggages: [{ type: "checked", quantity: 2 }] }],
        },
        {
          departing_at: "2026-12-28T23:10:00",
          arriving_at: "2026-12-29T14:00:00",
          origin: { iata_code: "ADD" },
          destination: { iata_code: "CAN" },
          marketing_carrier: { iata_code: "ET", name: "Ethiopian Airlines" },
          marketing_carrier_flight_number: "606",
        },
      ],
    },
  ],
};

describe("Duffel offer -> quote option", () => {
  it("converts to naira, adds the markup, keeps the route details", () => {
    const o = offerToOption(ethiopian, query, "Economy", 1500, 3)!;
    expect(o.fare).toBe(Math.round(812.4 * 1500 * 1.03));
    expect(o.currency).toBe("NGN");
    expect(o.airline).toBe("Ethiopian Airlines");
    expect(o.flightNumber).toBe("ET900 / ET606");
    expect(o.departureTime).toBe("10:25");
    expect(o.arrivalTime).toBe("14:00");
    expect(o.seatStatus).toBe("1 stop via ADD");
    expect(o.durationMinutes).toBe(17 * 60 + 35);
    expect(o.fareClasses[0]).toMatchObject({ name: "Economy", baggage: "2 checked bags" });
  });

  it("drops an offer departing on another day", () => {
    const other = { ...ethiopian, slices: [{ ...ethiopian.slices![0], segments: [{ ...ethiopian.slices![0].segments![0], departing_at: "2026-12-29T01:00:00" }] }] };
    expect(offerToOption(other, query, "Economy", 1500, 3)).toBeNull();
  });

  it("reads ISO durations", () => {
    expect(isoMinutes("PT2H26M")).toBe(146);
    expect(isoMinutes("P1DT2H")).toBe(1560);
    expect(isoMinutes(null)).toBeNull();
  });
});

describe("Duffel search", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.DUFFEL_ACCESS_TOKEN = "duffel_live_x";
    process.env.FX_RATE_USD_NGN = "1500";
    process.env.INTERNATIONAL_MARKUP_PERCENT = "3";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("asks Duffel for one adult in the cabin and returns naira fares", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ data: { offers: [ethiopian] } }), { status: 201 });
    }) as unknown as typeof fetch;
    const result = await searchDuffel(query, fakeFetch);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("https://api.duffel.com/air/offer_requests?return_offers=true");
    expect((calls[0].init.headers as Record<string, string>)["Duffel-Version"]).toBe("v2");
    expect(JSON.parse(String(calls[0].init.body)).data).toMatchObject({
      slices: [{ origin: "LOS", destination: "CAN", departure_date: "2026-12-28" }],
      passengers: [{ type: "adult" }],
      cabin_class: "economy",
    });
    expect(result.options.map((o) => o.fare)).toEqual([Math.round(812.4 * 1500 * 1.03)]);
  });

  it("a Duffel error is reported, not quoted as no flights", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ errors: [{ title: "Unauthorized", message: "The access token is invalid" }] }), { status: 401 })) as unknown as typeof fetch;
    await expect(searchDuffel(query, fakeFetch)).rejects.toThrow("The access token is invalid");
  });
});

describe("Duffel only with a live token", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  it("live token: on", () => {
    process.env.DUFFEL_ACCESS_TOKEN = "duffel_live_abc";
    expect(duffelConfigured()).toBe(true);
  });
  it("test token: off, so no made-up flights reach customers", () => {
    process.env.DUFFEL_ACCESS_TOKEN = "duffel_test_abc";
    delete process.env.DUFFEL_ALLOW_TEST;
    expect(duffelConfigured()).toBe(false);
  });
  it("test token with DUFFEL_ALLOW_TEST=true: on (for trying it)", () => {
    process.env.DUFFEL_ACCESS_TOKEN = "duffel_test_abc";
    process.env.DUFFEL_ALLOW_TEST = "true";
    expect(duffelConfigured()).toBe(true);
  });
  it("no token: off", () => {
    delete process.env.DUFFEL_ACCESS_TOKEN;
    expect(duffelConfigured()).toBe(false);
  });
});
