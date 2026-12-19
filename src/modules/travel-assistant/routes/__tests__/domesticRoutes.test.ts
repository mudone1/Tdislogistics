import { describe, it, expect, jest, beforeEach, beforeAll, afterAll } from "@jest/globals";
jest.mock("../../../airline-connectors/storage/prismaClient", () => ({
  prisma: { $executeRawUnsafe: jest.fn(), $queryRawUnsafe: jest.fn(async () => []), $executeRaw: jest.fn() },
}));

import { airlinesForDomesticRoute, routeDecision, routeFile, setOverridesForTest } from "../domesticRoutes";
import { airlinesToQuery } from "../../search/quoteSearch";

const VERIFIED_DAY = new Date(`${routeFile().updatedAt}T12:00:00Z`);
const search = (airline: string, o: string, d: string, now = VERIFIED_DAY) => routeDecision(airline, o, d, now).search;

beforeEach(() => setOverridesForTest([]));

describe("routes read from the airlines' own booking systems", () => {
  it("LOS → ABV: every VARS airline and ValueJet sell it", () => {
    for (const a of ["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET"]) expect(search(a, "LOS", "ABV")).toBe(true);
  });
  it("XeJet only flies its four airports", () => {
    expect(search("XEJET", "LOS", "PHC")).toBe(false);
    expect(search("XEJET", "ABV", "QUS")).toBe(true);
  });
  it("Rano: Kaduna–Lagos yes, Lagos–Port Harcourt no", () => {
    expect(search("RANO", "KAD", "LOS")).toBe(true);
    expect(search("RANO", "LOS", "PHC")).toBe(false);
  });
  it("United: Abuja–Ekiti yes; Enugu Air: Abuja–Sokoto no", () => {
    expect(search("UNITED", "ABV", "EKK")).toBe(true);
    expect(search("ENUGU", "ABV", "SKO")).toBe(false);
  });
  it("ValueJet: Lagos–Calabar yes, Lagos–Kano no", () => {
    expect(search("VALUEJET", "LOS", "CBQ")).toBe(true);
    expect(search("VALUEJET", "LOS", "KAN")).toBe(false);
  });
});

describe("uncertain data never excludes an airline", () => {
  it("airlines without a complete route list are always searched", () => {
    for (const a of ["AIRPEACE", "IBOM", "AERO", "ARIK", "OVERLAND"]) expect(search(a, "LOS", "YOL")).toBe(true);
  });
  it("an old route list is searched to be safe", () => {
    const later = new Date(VERIFIED_DAY.getTime() + (routeFile().staleAfterDays + 1) * 86_400_000);
    expect(search("XEJET", "LOS", "PHC", later)).toBe(true);
  });
  it("unknown airline is searched", () => {
    expect(search("NEWAIR", "LOS", "ABV")).toBe(true);
  });
});

describe("admin overrides win", () => {
  it("inactive stops a listed route; active adds an unlisted one", () => {
    setOverridesForTest([
      { airline: "UNITED", origin: "LOS", destination: "ABV", status: "inactive", note: "suspended", updatedBy: "ops", updatedAt: "2026-12-10" },
      { airline: "XEJET", origin: "LOS", destination: "PHC", status: "active", note: null, updatedBy: "ops", updatedAt: "2026-12-10" },
    ]);
    expect(search("UNITED", "LOS", "ABV")).toBe(false);
    expect(search("XEJET", "LOS", "PHC")).toBe(true);
  });
});

describe("airline selection", () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: VERIFIED_DAY, doNotFake: ["nextTick", "setImmediate"] });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it("Lagos → Port Harcourt skips XeJet and Rano", () => {
    const picked = airlinesForDomesticRoute(["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET", "AIRPEACE"], "LOS", "PHC");
    expect(picked).toEqual(["ENUGU", "UNITED", "VALUEJET", "AIRPEACE"]);
  });
  it("Kano → Sokoto: only Rano and United among the browser-driven airlines", () => {
    const picked = airlinesToQuery(null, "KAN", "SKO", true);
    expect(picked.filter((a) => ["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET"].includes(a))).toEqual(["RANO"]);
  });
  it("international routes: Air Peace where it flies, and the international search", () => {
    expect(airlinesToQuery(null, "LOS", "LHR", true)).toEqual(["ENUGU", "UNITED", "XEJET", "RANO", "VALUEJET", "AIRPEACE", "GOOGLEFLIGHTS"]);
  });
  it("Abuja → Ekiti is now domestic (was treated as international)", () => {
    const picked = airlinesToQuery(null, "ABV", "EKK", true);
    expect(picked).not.toContain("GOOGLEFLIGHTS");
    expect(picked).toContain("UNITED");
  });
});
