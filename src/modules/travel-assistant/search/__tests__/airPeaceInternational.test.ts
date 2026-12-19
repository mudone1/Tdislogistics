import { describe, it, expect } from "@jest/globals";
import { airlinesForChosen, airlinesToQuery } from "../quoteSearch";
import { airPeaceSearcher } from "../../../../../connector-service/src/flybro/FlyBroSearch";
import type { FlightOption, FlightSearchQuery } from "../../core/types";

const option = (flightNumber: string, fare: number) => ({ flightNumber, fare }) as FlightOption;

// TDIS, 2026-12-19: Air Peace's international fares come the way its domestic ones do.
describe("Air Peace on international routes", () => {
  it("is searched where it flies, named or not", () => {
    expect(airlinesToQuery(null, "LOS", "LON", true)).toEqual(expect.arrayContaining(["AIRPEACE", "GOOGLEFLIGHTS"]));
    expect(airlinesToQuery(null, "LOS", "ACC", true)).toContain("AIRPEACE");
    expect(airlinesToQuery(null, "ABV", "DOH", true)).not.toContain("AIRPEACE");
    expect(airlinesForChosen(["AIRPEACE"], airlinesToQuery(null, "LOS", "LON", true))).toContain("AIRPEACE");
  });
  it("London is Gatwick and Heathrow; one failing doesn't lose the other", async () => {
    const asked: string[] = [];
    const search = airPeaceSearcher(async (q: FlightSearchQuery) => {
      asked.push(q.destination);
      if (q.destination === "LGW") throw new Error("Air Peace doesn't fly LOS to LGW");
      return { query: q, searchedAt: "", options: [option("P4-1 - P4-9", 5), option("P4-2 - P4-9", 4), option("P4-3 - P4-9", 3), option("P4-4 - P4-9", 2), option("P4-9", 9)] };
    });
    const r = await search({ origin: "LOS", destination: "LON", date: "2027-01-15" } as FlightSearchQuery);
    expect(asked.sort()).toEqual(["LGW", "LHR"]);
    expect(r.options.map((o) => o.fare)).toEqual([4, 3, 2, 9]);
  });
  it("a search that didn't load is never reported as no flight", async () => {
    const search = airPeaceSearcher(async (q: FlightSearchQuery) => {
      throw new Error(q.destination === "LGW" ? "Air Peace doesn't fly LOS to LGW" : "prices didn't load");
    });
    await expect(search({ origin: "LOS", destination: "LON", date: "2027-01-15" } as FlightSearchQuery)).rejects.toThrow("didn't load");
  });
});
