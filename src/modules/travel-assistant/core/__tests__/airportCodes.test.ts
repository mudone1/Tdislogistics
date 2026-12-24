import type { FlightOption, FlightSearchQuery } from "../types";
import { airlineCodes, offeredCode, sameAirport, withEitherCode } from "../airportCodes";
import { pickLegToChange } from "@/modules/booking-desk/rescheduleRequest";

const query = { origin: "ABV", destination: "ANA", date: "2027-01-06" } as FlightSearchQuery;
const flight = { flightNumber: "UN0520" } as FlightOption;
const answer = (q: FlightSearchQuery, options: FlightOption[]) => ({ query: q, options, searchedAt: "" });

describe("Anambra is ANA on some airlines and CHE on others (TDIS, 2026-12-24)", () => {
  it("uses the code the site offers", () => {
    expect(offeredCode("ANA", ["ACC", "CHE", "ABB"])).toBe("CHE"); // United
    expect(offeredCode("ANA", ["ANA", "LOS"])).toBe("ANA");
    expect(offeredCode("ANA", ["ABV", "LOS"])).toBeNull();
    expect(offeredCode("LOS", ["ABV", "LOS"])).toBe("LOS");
  });
  it("only Anambra has two codes", () => {
    expect(airlineCodes("ana")).toEqual(["ANA", "CHE"]);
    expect(airlineCodes("LOS")).toEqual(["LOS"]);
    expect(sameAirport("CHE", "ANA")).toBe(true);
    expect(sameAirport("ENU", "ANA")).toBe(false);
  });
  it("searches both and keeps the one with flights, named as asked", async () => {
    for (const has of ["ANA", "CHE"]) {
      const r = await withEitherCode(async (q) => {
        if (q.destination !== has) throw new Error("X doesn't fly it");
        return answer(q, [flight]);
      })(query);
      expect(r.options).toHaveLength(1);
      expect(r.query.destination).toBe("ANA");
    }
  });
  it("a search that failed isn't told as \"doesn't fly\"", async () => {
    const search = withEitherCode(async (q) => {
      throw new Error(q.destination === "ANA" ? "X doesn't fly it" : "HTTP 502");
    });
    await expect(search(query)).rejects.toThrow("HTTP 502");
  });
  it("any other route is searched once", async () => {
    const search = jest.fn(async (q: FlightSearchQuery) => answer(q, []));
    await withEitherCode(search)({ ...query, destination: "LOS" });
    expect(search).toHaveBeenCalledTimes(1);
  });
  it("R on a ticket that says CHE", () => {
    const legs = [{ route: "ABV - CHE" }, { route: "CHE - ABV" }];
    expect(pickLegToChange(legs, { origin: "ANA", destination: "ABV", leg: null })).toBe(1);
  });
});
