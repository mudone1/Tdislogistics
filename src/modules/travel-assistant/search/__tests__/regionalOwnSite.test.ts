import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { airlinesToQuery, searchAllAirlines, signInAirlinesFor } from "../quoteSearch";
import { isAbroad, isRegional } from "../../core/nigerianAirports";
import { cabinFares, firstOpenFare, type ClassRow } from "../../booking/crane/craneFares";
import { rescheduleFare } from "../../booking/crane/CraneReschedule";
import { seatPlan } from "../../booking/SeatsShortError";
import { toFlightOptions } from "../airpeace/AirPeaceAgentSearch";

// TDIS, 2026-12-26: Ibom Accra-Lagos QI-603, as its site listed it that day.
const row = (cls: string, seats: number, price: number, baggageKg = 30): ClassRow => ({ cls, basis: `${cls}RT`, seats, price, priceText: "", baggageKg });
const QI603 = [row("Y", 6, 549500), row("B", 5, 468200), row("M", 8, 403600), row("L", 4, 325200), row("K", 0, 283100), row("Q", 0, 252300)];

describe("the cabin on flights abroad is told by the letter", () => {
  it("30 kg economy is economy: the lowest open class is booked and quoted", () => {
    const fares = cabinFares(QI603, "ECONOMY", "IBOM", null, true);
    const p = seatPlan(fares, 1);
    expect(p.kind === "ok" && fares[p.index]!.cls).toBe("L");
    expect(firstOpenFare(QI603, "BUSINESS", "IBOM", null, true)).toBeNull();
    const [option] = toFlightOptions([{ cabin: "ECONOMY", flights: [{ flightNo: "QI-603", from: "ACC", to: "LOS", stops: 0, departs: "2026-12-26T17:15", arrives: "2026-12-26T19:15", fare: 252300, currency: "NGN", classes: QI603 }] }], "2026-12-26", (f) => f, "Ibom Air", "IBOM");
    expect(option!.fareClasses[0]).toMatchObject({ name: "Economy", fare: 325200, soldOut: false, seatsLeft: 4, baggage: "30KG" });
  });
  it("business by letter, cheapest first; inside Nigeria the baggage still tells it", () => {
    const rows = [...QI603, row("J", 2, 900000, 40), row("D", 2, 700000, 30)];
    expect(cabinFares(rows, "BUSINESS", "IBOM", null, true).map((r) => r.cls)).toEqual(["D", "J"]);
    expect(cabinFares(QI603, "ECONOMY", "IBOM")).toEqual([]);
  });
  // Every letter these airlines listed on 22-26 Dec 2026.
  it.each([
    ["AIRPEACE", "UXVTNMLKHBSY", "DCJ"],
    ["ARIK", "VUQOMLKHBSY", "DCJ"],
    ["AERO", "UVNPOQRMLKHBSY", "DCJ"],
    ["IBOM", "QKLMBY", "DCJ"],
  ] as const)("%s: every economy letter with 30 kg stays economy", (airline, economy, business) => {
    const rows = [...(economy + business)].map((c, i) => row(c, 9, 100000 + i));
    expect(cabinFares(rows, "ECONOMY", airline, null, true).map((r) => r.cls).join("")).toBe(economy);
    expect(cabinFares(rows, "BUSINESS", airline, null, true).map((r) => r.cls).join("")).toBe(business);
  });
  it("a reschedule stays in economy too", () => {
    expect(rescheduleFare([...QI603, row("J", 2, 900000)], { cls: "Q", basis: "QRT" }, 1, "IBOM", true)).toMatchObject({ kind: "ok", row: { cls: "L" } });
  });
});

describe("regional quotes come from the airlines' own sites", () => {
  beforeEach(() => { (["log", "warn", "error"] as const).forEach((m) => jest.spyOn(console, m).mockImplementation(() => {})); });
  afterEach(() => { jest.restoreAllMocks(); });

  it("which routes, which airlines", () => {
    expect([isRegional("ACC", "LOS"), isRegional("ABV", "ACC"), isRegional("LOS", "LHR"), isRegional("LOS", "ABV"), isRegional("ACC", "DKR")]).toEqual([true, true, false, false, false]);
    expect([isAbroad("LOS", "CHE"), isAbroad("ACC", "LOS")]).toEqual([false, true]);
    expect(airlinesToQuery(null, "ACC", "LOS", true)).toEqual(expect.arrayContaining(["UNITED", "AIRPEACE", "IBOM", "GOOGLEFLIGHTS"]));
    expect(airlinesToQuery(null, "LOS", "LHR", true)).not.toContain("IBOM");
    expect(signInAirlinesFor("ACC", "LOS")).toContain("IBOM");
    expect(signInAirlinesFor("LOS", "LHR")).toEqual([]);
  });

  const search = async (ibomSite: object, extra: object = { signIn: true }) => {
    const asked: string[] = [];
    const option = (airline: string, fare: number) => ({ airline, fare, currency: "NGN", fareClasses: [{ name: "Economy", fare, currency: "NGN", soldOut: false }] });
    jest.spyOn(global, "fetch").mockImplementation((async (_u: string, init: { body: string }) => {
      const b = JSON.parse(init.body);
      asked.push(b.airline + (b.purpose ? `:${b.purpose}` : ""));
      const query = { origin: "ACC", destination: "LOS", date: "2026-12-26" };
      const options =
        b.airline === "GOOGLEFLIGHTS" ? [option("IBOM AIR", 385648), option("United Nigeria", 401147), option("Africa World Airlines", 487600)]
        : b.airline === "UNITED" ? [option("United Nigeria", 428461)]
        : b.purpose === "portal" ? undefined : [option("Ibom Air", 350000)];
      return new Response(JSON.stringify(options ? { query, options, searchedAt: "" } : { query, searchedAt: "", ...ibomSite }), { status: 200 });
    }) as never);
    const r = await searchAllAirlines(["UNITED", "IBOM", "GOOGLEFLIGHTS"], "ACC", "LOS", "2026-12-26", true, ["Economy"], { deadlineAt: Date.now() + 60_000, ...extra });
    return { asked, prices: r.options.map((o) => `${o.airline} ${o.fare}`) };
  };
  const site = { options: [{ airline: "Ibom Air", fare: 353900, currency: "NGN", fareClasses: [{ name: "Economy", fare: 353900, currency: "NGN", soldOut: false }] }] };

  it("Ibom's own site only; the search service's price for it (and United) is left out", async () => {
    const r = await search(site);
    expect(r.asked).not.toContain("IBOM");
    expect(r.prices.sort()).toEqual(["Africa World Airlines 487600", "Ibom Air 353900", "United Nigeria 428461"]);
  });
  it("its site can't be read: FlyBro is asked, never the search service's price", async () => {
    const r = await search({ options: [], error: "portal is busy" });
    expect(r.asked).toEqual(expect.arrayContaining(["IBOM:portal", "IBOM"]));
    expect(r.prices).toContain("Ibom Air 350000");
    expect(r.prices.join()).not.toContain("385648");
  });
  it("the website never signs in", async () => {
    expect((await search(site, {})).asked).not.toContain("IBOM:portal");
  });
});
