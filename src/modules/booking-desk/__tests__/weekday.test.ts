import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { readBookingRequest } from "../bookingRequest";
import { todayForAi, weekdayDates } from "../../travel-assistant/parser/weekdayDate";

const mockAi = jest.fn<(...a: unknown[]) => Promise<string>>();
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: (...a: unknown[]) => mockAi(...a) }));

const WED = "2026-12-30";

// "Asaba to abuja Friday", sent on Wednesday 30 December, was booked for the 31st (TDIS, 2026-12-30).
describe("a weekday in the message decides the date", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(`${WED}T17:33:00Z`) });
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("the booking that went wrong", async () => {
    mockAi.mockResolvedValue(JSON.stringify({ airline: "United", origin: "ABB", destination: "ABV", date: "2026-12-31", passengers: [{ title: "Mr", fullName: "Tunde bello" }] }));
    const r = await readBookingRequest("Mr Tunde bello\n\nAsaba to abuja Friday\nUnited");
    expect(r).toMatchObject({ date: "2027-01-01", origin: "ABB", destination: "ABV", returnDate: null });
    expect(JSON.stringify(mockAi.mock.calls[0])).toContain("Today is Wednesday 2026-12-30. The coming days: Thursday 2026-12-31, Friday 2027-01-01");
  });
  it("without the AI, a passenger called Friday is no date", async () => {
    mockAi.mockRejectedValue(new Error("no AI"));
    expect((await readBookingRequest("United ABB ABV Saturday\nMr Elijah Friday")).date).toBe("2027-01-02");
    expect((await readBookingRequest("United ABB ABV\nMr Elijah Friday")).date).toBeNull();
    mockAi.mockResolvedValue(JSON.stringify({ airline: "United", origin: "ABB", destination: "ABV", date: null, passengers: [{ title: "Mr", fullName: "Elijah Friday" }] }));
    expect((await readBookingRequest("United ABB ABV\nMr Elijah Friday")).date).toBeNull();
  });

  const one = (date: string | null, text: string, names: string[] = []) => weekdayDates({ date, returnDate: null }, text, names, WED).date;
  it.each([
    ["2026-12-31", "ABB ABV Friday", "2027-01-01"],
    ["2027-01-08", "ABB ABV fri 7am", "2027-01-01"], // a week too late
    ["2027-01-01", "this Friday 7:30", "2027-01-01"],
    [null, "coming Sunday", "2027-01-03"],
    ["2026-12-31", "Friday 2 pax", "2027-01-01"],
    ["2027-01-02", "Friday or Saturday", "2027-01-02"],
    ["2027-01-08", "next Friday", "2027-01-08"],
    ["2027-01-01", "next Friday", "2027-01-01"],
    ["2027-01-07", "next Friday", null], // asked about
    ["2026-12-31", "Mr Ade Obi DOB 12/03/1985 Friday", "2027-01-01"],
    // The day is said another way: left alone.
    ["2026-12-31", "tomorrow", "2026-12-31"],
    ["2026-12-31", "tomorrow, not Friday", "2026-12-31"],
    ["2027-01-15", "Friday 15th Jan", "2027-01-15"],
    ["2027-01-15", "Friday 15", "2027-01-15"],
    ["2027-01-15", "Fri 15/1", "2027-01-15"],
    ["2026-12-31", "ABB ABV sunny@monday.com", "2026-12-31"],
  ])("%s from %s is %s", (read, text, want) => expect(one(read, text)).toBe(want));
  it("Friday said on a Friday keeps what was read, today or next week", () => {
    for (const d of ["2027-01-01", "2027-01-08"]) expect(weekdayDates({ date: d, returnDate: null }, "ABB ABV Friday", [], "2027-01-01").date).toBe(d);
  });
  it("people called Friday, Sunday or Monday", () => {
    expect(one("2026-12-31", "Mr Elijah Friday\nABB ABV 31 Dec", ["Elijah Friday"])).toBe("2026-12-31");
    expect(one("2026-12-31", "B United\nElijah FRIDAY\nABB ABV", ["Elijah FRIDAY"])).toBe("2026-12-31");
    expect(one("2026-12-31", "Mr Sunday Okoro ABB ABV", [])).toBe("2026-12-31");
    expect(one("2026-12-31", "Mr Sunday Okoro ABB ABV Friday", ["Sunday Okoro"])).toBe("2027-01-01");
  });
  it("round trips", () => {
    const two = (date: string, returnDate: string, text: string) => Object.values(weekdayDates({ date, returnDate }, text, [], WED));
    expect(two("2026-12-31", "2027-01-02", "ABB ABV Friday return Sunday")).toEqual(["2027-01-01", "2027-01-03"]);
    expect(two("2026-12-31", "2027-01-02", "ABB ABV Friday\nABV ABB Sunday")).toEqual(["2027-01-01", "2027-01-03"]);
    expect(two("2026-12-31", "2027-01-02", "ABB ABV tomorrow return Friday")).toEqual(["2026-12-31", "2027-01-01"]);
    expect(two("2026-12-31", "2027-01-05", "ABB ABV Friday return 5th Jan")).toEqual(["2027-01-01", "2027-01-05"]);
    expect(two("2027-01-10", "2027-01-14", "ABB ABV 10 Jan, back on Friday")).toEqual(["2027-01-10", "2027-01-15"]);
  });
  it("every day of the week, from every day", () => {
    for (let t = 0; t < 7; t++) {
      const today = new Date(Date.UTC(2026, 11, 28 + t)).toISOString().slice(0, 10);
      for (const [i, name] of ["sunday", "MON", "Tues", "wednesday", "thurs", "fri", "Saturday"].entries()) {
        const got = weekdayDates({ date: null, returnDate: null }, `LOS ABV ${name}`, [], today).date!;
        expect(new Date(`${got}T00:00:00Z`).getUTCDay()).toBe(i);
        expect((Date.parse(got) - Date.parse(today)) / 86_400_000).toBeLessThan(7);
        expect(got >= today).toBe(true);
      }
    }
    expect(todayForAi("2027-01-02")).toMatch(/^Saturday 2027-01-02\. The coming days: Sunday 2027-01-03.*Saturday 2027-01-09$/);
  });
});
