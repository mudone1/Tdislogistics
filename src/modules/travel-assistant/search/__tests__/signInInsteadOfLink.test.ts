import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { fareOrSignIn, searchAllAirlines, type AirlineSearchResult } from "../quoteSearch";

// TDIS, 2026-12-23: an airline FlyBro has no price for is read on its own site,
// signed in, instead of being sent as a link.
const query = { origin: "ABV", destination: "LOS", date: "2026-12-28" };
const fares = (from: string): AirlineSearchResult => ({ query, options: [{ airline: from, fareClasses: [] }], searchedAt: "" }) as unknown as AirlineSearchResult;
const fails = (error: string): AirlineSearchResult => ({ query, options: [], searchedAt: "", error });
const later = <T>(value: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(value), ms));

describe("FlyBro first, the airline's own site when it has no price", () => {
  it("a FlyBro price or a FlyBro 'doesn't fly' never signs in", async () => {
    const signIn = jest.fn(async () => fares("site"));
    expect(await fareOrSignIn("ARIK", Promise.resolve(fares("flybro")), signIn)).toEqual(fares("flybro"));
    const none = fails("Arik Air doesn't fly ABV to KAN on 2026-12-28 (no flight scheduled on FlyBro)");
    expect(await fareOrSignIn("ARIK", Promise.resolve(none), signIn)).toBe(none);
    expect(signIn).not.toHaveBeenCalled();
  });
  it("FlyBro failed: the site's price; both failed: the site's reason", async () => {
    const failed = Promise.resolve(fails("prices couldn't be read on FlyBro (status: failed)"));
    expect(await fareOrSignIn("ARIK", failed, async () => fares("site"))).toEqual(fares("site"));
    expect((await fareOrSignIn("ARIK", failed, async () => fails("portal is busy"))).error).toBe("portal is busy");
  });
  it("nothing on the site, or a route it doesn't sell, is a plain 'doesn't fly'", async () => {
    const failed = Promise.resolve(fails("status: failed"));
    expect((await fareOrSignIn("ARIK", failed, async () => ({ ...fares("x"), options: [] }))).error).toMatch(/doesn't fly ABV to LOS/);
    expect((await fareOrSignIn("ARIK", failed, async () => fails("Arik Air doesn't offer ABV to LOS in its search list."))).error).toMatch(/doesn't fly ABV to LOS/);
  });
  it("FlyBro slow: both at once, the first price wins, and one failing waits for the other", async () => {
    expect(await fareOrSignIn("ARIK", later(fares("flybro"), 80), () => later(fares("site"), 10), 5)).toEqual(fares("site"));
    expect(await fareOrSignIn("ARIK", later(fares("flybro"), 20), () => later(fares("site"), 90), 5)).toEqual(fares("flybro"));
    expect(await fareOrSignIn("ARIK", later(fares("flybro"), 40), () => later(fails("busy"), 5), 5)).toEqual(fares("flybro"));
    expect(await fareOrSignIn("ARIK", later(fails("pending"), 10), () => later(fares("site"), 40), 5)).toEqual(fares("site"));
  });
});

describe("which searches sign in", () => {
  afterEach(() => { jest.restoreAllMocks(); });
  const run = async (extra: object, to = "LOS") => {
    const asked: { airline: string; purpose?: string; cabins?: string[] }[] = [];
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(global, "fetch").mockImplementation((async (_u: string, init: { body: string }) => {
      asked.push(JSON.parse(init.body));
      return new Response(JSON.stringify(fails("status: failed")), { status: 200 });
    }) as never);
    await searchAllAirlines(["AIRPEACE", "OVERLAND"], "ABV", to, "2026-12-28", false, ["Premium Eco"], extra);
    return asked.filter((a) => a.purpose === "portal");
  };
  const deadlineAt = Date.now() + 60_000;
  it("only the WhatsApp quote, on a domestic route, Overland included", async () => {
    expect(await run({ deadlineAt, signIn: true })).toEqual([
      expect.objectContaining({ airline: "AIRPEACE", cabins: ["Premium Eco", "Business"] }),
      expect.objectContaining({ airline: "OVERLAND" }),
    ]);
    expect(await run({ deadlineAt })).toEqual([]);
    expect(await run({ deadlineAt, signIn: true }, "LGW")).toEqual([]);
  });
});

describe("a slow first search", () => {
  afterEach(() => { jest.restoreAllMocks(); });
  it("the second try waits the airline's full time, not 25s (Enugu, 2026-12-24)", async () => {
    ["error", "warn"].forEach((m) => jest.spyOn(console, m as "error").mockImplementation(() => {}));
    const waits: number[] = [];
    jest.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { waits.push(ms); return new AbortController().signal; });
    let n = 0;
    jest.spyOn(global, "fetch").mockImplementation((async () => new Response(JSON.stringify(n++ ? fares("Enugu Air") : fails("timed out after 45s")), { status: 200 })) as never);
    await searchAllAirlines(["ENUGU"], "ABV", "LOS", "2026-12-28", true, ["Economy"], { deadlineAt: Date.now() + 95_000 });
    expect(waits).toEqual([45_000, 45_000]);
  });
});
