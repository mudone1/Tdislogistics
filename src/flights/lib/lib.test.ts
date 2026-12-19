import { describe, expect, it } from "vitest";
import { RateLimiter } from "./rateLimit";
import { TtlCache } from "./ttlCache";
import { formatNaira, percentOf } from "./money";
import { isISODate, timeToMinutes } from "./dates";
import { AIRPORTS, isInternationalRoute } from "./airports";
import { NIGERIAN_DOMESTIC_AIRPORT_CODES } from "@/modules/travel-assistant/search/quoteSearch";
import { airlineChoice, offerMatchesChoice, onRequestAirlinesForRoute } from "./airlines";
import { TdisSearchProvider } from "@/flights/providers/TdisSearchProvider";

const liveAirlinesForRoute = (origin: string, destination: string) =>
  new TdisSearchProvider().airlinesFor({ origin, destination, date: "2030-01-10" });

describe("RateLimiter", () => {
  it("allows up to the limit in the window, then recovers", () => {
    const rl = new RateLimiter(3, 1000);
    expect(rl.take("ip", 2, 0)).toBe(true);
    expect(rl.take("ip", 2, 10)).toBe(false);
    expect(rl.take("ip", 1, 20)).toBe(true);
    expect(rl.take("ip", 1, 30)).toBe(false);
    expect(rl.take("other", 1, 30)).toBe(true);
    expect(rl.take("ip", 3, 1100)).toBe(true);
  });
});

describe("TtlCache", () => {
  it("expires entries and caps size", () => {
    const c = new TtlCache<number>(100, 2);
    c.set("a", 1, 0);
    expect(c.get("a", 50)).toBe(1);
    expect(c.get("a", 150)).toBeUndefined();
    c.set("a", 1, 0); c.set("b", 2, 0); c.set("c", 3, 0);
    expect(c.get("a", 1)).toBeUndefined();
    expect(c.get("c", 1)).toBe(3);
  });
});

describe("money and dates", () => {
  it("formats naira", () => expect(formatNaira(1234567)).toBe("₦1,234,567"));
  it("percentOf rounds to whole naira", () => expect(percentOf(85555, 10)).toBe(8556));
  it("isISODate rejects impossible dates", () => {
    expect(isISODate("2026-02-30")).toBe(false);
    expect(isISODate("2026-12-09")).toBe(true);
  });
  it("timeToMinutes", () => {
    expect(timeToMinutes("07:05")).toBe(425);
    expect(timeToMinutes("")).toBeNull();
  });
});

describe("airline selection (same as the bot)", () => {
  it("domestic routes search the bot's airline list, Air Peace/Aero/Arik/Ibom included where they fly", () => {
    expect(isInternationalRoute("ABV", "LOS")).toBe(false);
    expect(liveAirlinesForRoute("ABV", "LOS")).toEqual(["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET", "AIRPEACE", "IBOM", "AERO", "ARIK", "OVERLAND"]);
  });
  it("international routes add the international search (Google Flights)", () => {
    expect(liveAirlinesForRoute("LOS", "ACC")).toContain("GOOGLEFLIGHTS");
    expect(liveAirlinesForRoute("LOS", "LON")).toContain("GOOGLEFLIGHTS");
    expect(liveAirlinesForRoute("LOS", "ACC")).toContain("AIRPEACE");
    expect(liveAirlinesForRoute("ABV", "DOH")).not.toContain("AIRPEACE");
  });
  it("on-request airlines follow their route lists", () => {
    expect(onRequestAirlinesForRoute("QUO", "LOS").map((a) => a.name)).toContain("Ibom Air");
    expect(onRequestAirlinesForRoute("SKO", "BCU").map((a) => a.name)).not.toContain("Ibom Air");
  });
});

describe("airports", () => {
  it("every Nigerian airport on the page is domestic for the bot too", () => {
    const ng = AIRPORTS.filter((a) => a.country === "NG").map((a) => a.code);
    expect(ng.filter((c) => !NIGERIAN_DOMESTIC_AIRPORT_CODES.has(c))).toEqual([]);
  });
  it("Uyo is domestic, London and Dubai are international", () => {
    expect(isInternationalRoute("LOS", "QUO")).toBe(false);
    expect(isInternationalRoute("LOS", "LON")).toBe(true);
    expect(isInternationalRoute("DXB", "LON")).toBe(true);
  });
});

describe("airline choices", () => {
  const offer = (airline: string, airlineKey = "GOOGLEFLIGHTS") => ({ airline, airlineKey });
  const is = (id: string, o: { airline: string; airlineKey: string }) => offerMatchesChoice(o, airlineChoice(id)!);
  it("matches Nigerian airlines by connector key or by name", () => {
    expect(is("AIRPEACE", offer("Air Peace", "AIRPEACE"))).toBe(true);
    expect(is("AIRPEACE", offer("Air Peace"))).toBe(true);
    expect(is("UNITED", offer("United Nigeria", "UNITED"))).toBe(true);
    expect(is("UNITED", offer("United Airlines"))).toBe(false);
  });
  it("matches international airlines by name, including code-shares", () => {
    expect(is("ETHIOPIAN", offer("Ethiopian/flydubai"))).toBe(true);
    expect(is("EGYPTAIR", offer("EgyptAir"))).toBe(true);
    expect(is("KENYA", offer("Kenya Airways"))).toBe(true);
    expect(is("MEA", offer("MEA"))).toBe(true);
    expect(is("KLM", offer("KLM"))).toBe(true);
  });
  it("never matches a different airline", () => {
    expect(is("EMIRATES", offer("Qatar Airways"))).toBe(false);
    expect(is("AERO", offer("Aeroflot"))).toBe(false);
    expect(is("AIRPEACE", offer("Air France"))).toBe(false);
  });
});
