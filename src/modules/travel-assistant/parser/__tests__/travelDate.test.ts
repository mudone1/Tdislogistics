import { parseFlightQuery } from "../parseFlightQuery";
import { tooFarAhead, travelDate } from "../travelDate";

const at = (iso: string) => jest.useFakeTimers({ now: new Date(iso) });
afterEach(() => jest.useRealTimers());
const today = "2026-12-26";

describe("dates as TDIS customers write them (2026-12-26)", () => {
  it.each([
    ["26th", "2026-12-26"], ["on the 28th", "2026-12-28"], ["3rd", "2027-01-03"], ["4", "2027-01-04"], ["31st", "2026-12-31"],
    ["3 Feb", "2027-02-03"], ["Feb 3rd", "2027-02-03"], ["3rd of February", "2027-02-03"], ["26DEC", "2026-12-26"], ["03JAN", "2027-01-03"],
    ["28/12", "2026-12-28"], ["3/1/27", "2027-01-03"], ["03.01.2027", "2027-01-03"], ["2027-01-03", "2027-01-03"], ["3 Jan 2028", "2028-01-03"],
    ["tomorrow", "2026-12-27"], ["next tomorrow", "2026-12-28"], ["tmrw", "2026-12-27"], ["Monday", "2026-12-28"], ["thurs", "2026-12-31"],
    ["28th 10:30", "2026-12-28"], ["2 pax 28th", "2026-12-28"],
  ])("%s", (text, want) => {
    at("2026-12-26T12:00:00Z");
    expect(parseFlightQuery(`Abuja to Lagos ${text}`).date).toBe(want);
  });
  it("a day that month doesn't have: the next month that has it", () => {
    at("2027-01-31T12:00:00Z");
    expect(parseFlightQuery("ABV-LOS 30th").date).toBe("2027-03-30");
  });
  it("after midnight in Lagos, today is the new day", () => {
    at("2026-12-26T23:30:00Z");
    expect(parseFlightQuery("ABV-LOS today").date).toBe("2026-12-27");
  });
  it("a return without a month is counted from the outbound", () => {
    at("2026-12-26T12:00:00Z");
    expect(parseFlightQuery("ABV-LOS 28th return 3rd")).toMatchObject({ date: "2026-12-28", returnDate: "2027-01-03" });
    expect(parseFlightQuery("ABV-LOS 10 Feb return 15th")).toMatchObject({ date: "2027-02-10", returnDate: "2027-02-15" });
  });
  it("a name that starts like a month, a time or a count is no date", () => {
    at("2026-12-26T12:00:00Z");
    for (const t of ["ABV-LOS 2 Mary Bello", "ABV-LOS 10:30", "ABV-LOS 2 pax"]) expect([t, parseFlightQuery(t).date]).not.toEqual([t, "2027-03-02"]);
    expect(parseFlightQuery("ABV-LOS 10:30").date).toBeNull();
    expect(parseFlightQuery("ABV-LOS 2 pax").date).toBeNull();
  });
});

describe("travelDate: the AI's date put right", () => {
  it.each([
    ["2026-01-03", "3 Jan", "2027-01-03"], // read as last January
    ["2026-12-03", "on the 3rd", "2027-01-03"], // no month, passed this month
    ["2027-01-26", "26th", "2026-12-26"], // no month, today
    ["2026-09-20", "20 Sept", "2027-09-20"],
    ["2026-12-21", "21 Dec", "2026-12-21"], // five days ago: asked about
    ["2027-12-21", "21 Dec", "2026-12-21"],
    ["2026-01-03", "3 Jan 2026", "2026-01-03"], // the year is written
    ["2028-01-03", "3 Jan 2028", "2028-01-03"],
    ["2026-12-27", "tomorrow", "2026-12-27"],
    ["2026-01-26", "Jan 26", "2027-01-26"], // a day, not the year 26
    ["2026-12-28", "28 Dec 0730 08000002026", "2026-12-28"],
  ])("%s from %s is %s", (read, text, want) => expect(travelDate(read, text, today)).toBe(want));
  it("a return is counted from the outbound", () => {
    expect(travelDate("2026-12-05", "28th to return 5th", today, "2026-12-28")).toBe("2027-01-05");
  });
  it("12 months at most", () => {
    expect(tooFarAhead("2028-01-03", today)).toBe(true);
    expect(tooFarAhead("2027-12-20", today)).toBe(false);
  });
});
