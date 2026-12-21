import { describe, expect, it } from "@jest/globals";
import { noFlightsMessage, parseAvailability } from "../AirPeaceSearch";

// Text as the portal's Availability page showed it on 2026-12-21.
const page = `Lagos (LOS) - Abuja (ABV)
Thu, Dec 24 | 1 Adult (12+), | ONE_WAY
23/12/2026
Wednesday
116,400 NGN
Currency
NGN
P4
LOS - ABV
P4-7120 | Stop Count 0 | Duration 1 hour(s) 20 Minute(s) | 24/12/2026 06:30 - 24/12/2026 07:50
116,400.00 NGN
LOS - ABV
P4-7428 | Stop Count 0 | Duration 1 hour(s) 20 Minute(s) | 24/12/2026 09:35 - 24/12/2026 10:55
192,600.00 NGN
`;

describe("Air Peace availability", () => {
  it("reads each flight, not the day-by-day price bar", () => {
    expect(parseAvailability(page)).toEqual([
      { from: "LOS", to: "ABV", flightNo: "P4-7120", stops: 0, departs: "2026-12-24T06:30", arrives: "2026-12-24T07:50", fare: 116400, currency: "NGN" },
      { from: "LOS", to: "ABV", flightNo: "P4-7428", stops: 0, departs: "2026-12-24T09:35", arrives: "2026-12-24T10:55", fare: 192600, currency: "NGN" },
    ]);
  });
  it("Aero and Arik: lower-case stop count, 12-hour times (2026-12-21)", () => {
    const aero = "LOS - ABV\nN2-129 | Stop count 0 | Duration 1 diff_hour15 diff_minute | 10/01/2027 05:20 PM - 10/01/2027 06:35 PM\n137,512.00 NGN\nLOS - ABV\nW3-720 | Stop count 0 | Duration 1 diff_hour15 diff_minute | 10/01/2027 12:10 AM - 10/01/2027 12:50 PM\n114,405.00 NGN\n";
    expect(parseAvailability(aero)).toEqual([
      { from: "LOS", to: "ABV", flightNo: "N2-129", stops: 0, departs: "2027-01-10T17:20", arrives: "2027-01-10T18:35", fare: 137512, currency: "NGN" },
      { from: "LOS", to: "ABV", flightNo: "W3-720", stops: 0, departs: "2027-01-10T00:10", arrives: "2027-01-10T12:50", fare: 114405, currency: "NGN" },
    ]);
  });
  it("no flights", () => {
    expect(parseAvailability("Lagos (LOS) - Abuja (ABV)\nNo flights found for the selected date")).toEqual([]);
    expect(noFlightsMessage("x\nNo flights found for the selected date\ny")).toBe("No flights found for the selected date");
  });
});
