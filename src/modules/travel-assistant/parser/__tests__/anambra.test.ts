import { correctAirportsFromText } from "../airportCheck";
import { spellOutAnambra } from "../anambra";
import { parseFlightQuery } from "../parseFlightQuery";
import { parseRescheduleText } from "@/modules/booking-desk/rescheduleRequest";

// The dates in here ("20 Dec") are read against this day, whatever day the tests run.
beforeAll(() => void jest.useFakeTimers({ now: new Date("2026-12-10T12:00:00Z"), advanceTimers: true }));
afterAll(() => void jest.useRealTimers());

const route = (text: string) => {
  const r = parseFlightQuery(text);
  return `${r.origin}-${r.destination}`;
};

describe("ANA and CHE are Anambra (TDIS, 2026-12-24)", () => {
  it.each(["CHE ABV 03 JAN", "che abv 3 jan", "Che-Abv 3 Jan", "ana to abuja tomorrow", "ANA/ABV 3 Jan", "from che to abv 3 jan", "Anambra to Abuja 3 Jan", "che abuja"])("%s: from Anambra", (text) => {
    expect(route(text)).toBe("ANA-ABV");
  });
  it.each(["LOS CHE 3 Jan", "lagos to che tomorrow", "los-ana 3 jan 7am", "Lagos to Che, 3 Jan", "los che friday"])("%s: to Anambra", (text) => {
    expect(route(text)).toBe("LOS-ANA");
  });
  it("a return trip", () => {
    expect(parseFlightQuery("abv che 3 jan return 5 jan")).toMatchObject({ origin: "ABV", destination: "ANA", isRoundTrip: true });
  });
  it("a reschedule", () => {
    expect(parseRescheduleText("R che-los 20 Dec 2pm")).toMatchObject({ origin: "ANA", destination: "LOS" });
  });
  it("names are left alone", () => {
    for (const t of ["Miss Ana Bello", "Mr Che Ngwa\nMrs Ana Lagos Obi", "Los abv\nChe Ngwa", "abv los Ana Bello", "cheap flight to lagos"]) expect(spellOutAnambra(t)).toBe(t);
    expect(route("Ana Bello Lagos to Abuja 3 Jan")).toBe("LOS-ABV");
  });
  it("CHE from the AI becomes the real code", () => {
    const e = { origin: "CHE", destination: "ABV" };
    correctAirportsFromText(e, "che abv 3 jan");
    expect(e).toEqual({ origin: "ANA", destination: "ABV" });
  });
});
