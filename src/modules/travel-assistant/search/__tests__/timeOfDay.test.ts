import { describe, it, expect } from "@jest/globals";
import { applyTimePreference, departsWithin, departureMinutes, timePreferences } from "../timeOfDay";
import type { FlightOption, FlightSearchResult } from "../../core/types";

const flight = (airline: string, departureTime: string, arrivalTime: string): FlightOption => ({
  airline, flightNumber: null, departureTime, arrivalTime, date: "2026-12-16", durationMinutes: 70,
  fare: 98000, currency: "NGN", seatStatus: null, fareClasses: [], raw: "",
});
const leg = (origin: string, destination: string, date: string, times: [string, string, string][]): FlightSearchResult => ({
  query: { origin, destination, date } as FlightSearchResult["query"],
  options: times.map(([a, d, arr]) => flight(a, d, arr)),
  searchedAt: "2026-12-10T00:00:00Z",
});

describe("time windows (departure time only)", () => {
  it.each([
    ["05:59", "morning", false], ["06:00", "morning", true], ["11:59", "morning", true], ["12:00", "morning", false],
    ["11:59", "afternoon", false], ["12:00", "afternoon", true], ["17:59", "afternoon", true], ["18:00", "afternoon", true], ["18:01", "afternoon", false],
    ["15:59", "evening", false], ["16:00", "evening", true], ["21:30", "evening", true], ["23:59", "evening", true],
  ] as const)("%s in %s -> %s", (t, pref, ok) => {
    expect(departsWithin(t, pref)).toBe(ok);
  });

  it("reads 12-hour and ISO times too", () => {
    expect(departureMinutes("1:20 PM")).toBe(13 * 60 + 20);
    expect(departureMinutes("12:05am")).toBe(5);
    expect(departureMinutes("2026-12-16T16:45:00")).toBe(16 * 60 + 45);
    expect(departureMinutes("TBA")).toBeNull();
    expect(departsWithin("TBA", "afternoon")).toBe(false);
  });
});

describe("timePreferences", () => {
  it("one preference applies to both directions", () => {
    const msg = "ABV – LOS 16 December 2026, return 13 January 2027, afternoon, round trip";
    expect(timePreferences(msg)).toEqual({ outbound: "afternoon", return: "afternoon" });
  });
  it("different times for each direction", () => {
    expect(timePreferences("Abuja to Lagos 16 Dec morning, returning 13 Jan evening")).toEqual({ outbound: "morning", return: "evening" });
    expect(timePreferences("Abuja to Lagos 16 Dec, return 13 Jan evening, going morning")).toEqual({ outbound: "morning", return: "evening" });
  });
  it("no preference", () => {
    expect(timePreferences("ABV LOS 16 Dec")).toEqual({ outbound: null, return: null });
  });
  it("night counts as evening", () => {
    expect(timePreferences("lagos abuja tomorrow night").outbound).toBe("evening");
  });
});

describe("ABV–LOS round trip, afternoon", () => {
  const outbound = leg("ABV", "LOS", "2026-12-16", [
    ["Air Peace", "07:00", "08:15"], ["Air Peace", "13:30", "14:45"], ["United Nigeria", "11:40", "12:55"],
    ["United Nigeria", "17:10", "18:25"], ["ValueJet", "18:30", "19:45"],
  ]);
  const back = leg("LOS", "ABV", "2027-01-13", [
    ["Air Peace", "12:00", "13:15"], ["Ibom Air", "15:45", "17:00"], ["Ibom Air", "19:00", "20:15"],
  ]);
  const prefs = timePreferences("ABV – LOS 16 December 2026, return 13 January 2027, afternoon, round trip");

  it("filters each direction on its own, by departure time", () => {
    const out = applyTimePreference(outbound, prefs.outbound);
    const ret = applyTimePreference(back, prefs.return);
    expect(out.result.options.map((o) => `${o.airline} ${o.departureTime}`)).toEqual(["Air Peace 13:30", "United Nigeria 17:10"]);
    expect(out.hidden).toBe(3); // 07:00, 11:40 (lands 12:55 — arrival doesn't count), 18:30
    expect(ret.result.options.map((o) => `${o.airline} ${o.departureTime}`)).toEqual(["Air Peace 12:00", "Ibom Air 15:45"]);
    expect(out.result.query.origin).toBe("ABV");
    expect(ret.result.query.origin).toBe("LOS");
  });

  it("evening keeps 16:00 onwards", () => {
    const { result } = applyTimePreference(outbound, "evening");
    expect(result.options.map((o) => o.departureTime)).toEqual(["17:10", "18:30"]);
  });

  it("no preference keeps everything", () => {
    expect(applyTimePreference(outbound, null).result.options).toHaveLength(5);
  });
});
