import { describe, expect, it } from "@jest/globals";
import { isRescheduleTrigger, parseRescheduleText, pickLegToChange, writtenTime } from "../rescheduleRequest";
import { passengerSurnames, passengerSeats, pickDepartureTime, readTotalPayable, ticketCabin } from "../../travel-assistant/booking/vars-platform/VarsReschedule";

// The dates in here ("20 Dec") are read against this day, whatever day the tests run.
beforeAll(() => void jest.useFakeTimers({ now: new Date("2026-12-10T12:00:00Z"), advanceTimers: true }));
afterAll(() => void jest.useRealTimers());

describe("R: reading the change", () => {
  it("trigger", () => {
    expect(isRescheduleTrigger("R ABV-LOS 20 Dec")).toBe(true);
    expect(isRescheduleTrigger("r 20th dec")).toBe(true);
    expect(isRescheduleTrigger("Reschedule please")).toBe(false);
    expect(isRescheduleTrigger("R")).toBe(false);
  });
  it("times", () => {
    expect(writtenTime("20th Dec 2pm")?.time).toBe("14:00");
    expect(writtenTime("20 Dec 12:20")?.time).toBe("12:20");
    expect(writtenTime("20 Dec 7.30am")?.time).toBe("07:30");
    expect(writtenTime("20th Dec")).toBeNull();
  });
  it("airport codes as staff write them, on a round-trip ticket", () => {
    const r = parseRescheduleText("R\nAbv-Qrw\n\n18th December\n\n11am");
    expect(r).toMatchObject({ origin: "ABV", destination: "QRW", time: "11:00", leg: null });
    const legs = [{ route: "ABV - QRW" }, { route: "QRW - ABV" }];
    expect(pickLegToChange(legs, r)).toBe(0);
    expect(pickLegToChange(legs, parseRescheduleText("R Qrw-Abv 22 Dec"))).toBe(1);
    expect(parseRescheduleText("R Cbq to Qow 20 Dec")).toMatchObject({ origin: "CBQ", destination: "QOW" });
  });
  it("route, date and time", () => {
    const r = parseRescheduleText("R Jos to Abuja 20th Dec 12:20pm");
    expect(r).toMatchObject({ origin: "JOS", destination: "ABV", time: "12:20", leg: null });
    expect(r.date).toMatch(/^\d{4}-12-20$/);
    expect(parseRescheduleText("R 17 Dec")).toMatchObject({ origin: null, destination: null, time: null });
    expect(parseRescheduleText("R return 22nd Dec").leg).toBe("return");
    expect(parseRescheduleText("R Enu Abv on Wednesday")).toMatchObject({ origin: "ENU", destination: "ABV" });
    const tomorrow = parseRescheduleText("R for tomorrow, same route, same time");
    expect(tomorrow).toMatchObject({ origin: null, destination: null, time: null, sameTime: true });
    expect(parseRescheduleText("R Enu Abv on Wednesday")).toMatchObject({ time: null, sameTime: false });
    expect(tomorrow.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(() => parseRescheduleText("R next week sometime")).toThrow(/No new date/);
  });
  it("a route is never dropped or turned round (TDIS, 2026-12-28)", () => {
    const los = { origin: "LOS", destination: "ABV", time: "06:50" };
    for (const t of ["R Lagos to Abuja 20 Dec 6:50am", "R LOSABV 20 Dec 6:50am", "R LOS_ABV 20 Dec 6:50am", "R Lagos (LOS) to Abuja (ABV) 20 Dec 6:50am", "R to Abuja from Lagos 20 Dec 6:50am", "R Ibom Air Lagos Abuja 20 Dec 6:50am", "R\nLOS → ABV\n20 Dec\n6:50am"]) {
      expect(parseRescheduleText(t)).toMatchObject(los);
    }
    // Not sure: asked, instead of keeping the ticket's route.
    for (const t of ["R Lagos to Abj 20 Dec 6:50am", "R Lag to Abj 20 Dec 6:50am", "R lago-abuja 20 Dec"]) expect(() => parseRescheduleText(t)).toThrow(/couldn't read the new route/);
    expect(() => parseRescheduleText("R change from Abuja-Lagos to Lagos-Abuja 20 Dec 6:50am")).toThrow(/more than one route/);
    // No route written: the ticket's own.
    for (const t of ["R 20 Dec", "R change to Monday 7am", "R move the flight to 20 Dec", "R reschedule to tomorrow morning 7am", "R from Friday to Monday", "R 20-Dec 7am", "R 20 Dec - morning 7am", "R same route, 20 Dec, same time", "R date change to 22/12 10am", "R return 22nd Dec 7am"]) {
      expect(parseRescheduleText(t)).toMatchObject({ origin: null, destination: null });
    }
    // A correction to an earlier "R ...".
    const first = parseRescheduleText("R Abuja to Lagos 20 Dec 6:50am");
    expect(parseRescheduleText("Lagos to Abuja", first)).toMatchObject(los);
    expect(parseRescheduleText("R 3pm", first)).toMatchObject({ origin: "ABV", destination: "LOS", time: "15:00" });
  });
  it("which flight of the ticket", () => {
    const one = [{ route: "ABV - LOS" }];
    const two = [{ route: "ABV - LOS" }, { route: "LOS - ABV" }];
    expect(pickLegToChange(one, { origin: "JOS", destination: "ABV", leg: null })).toBe(0);
    expect(pickLegToChange(two, { origin: "LOS", destination: "ABV", leg: null })).toBe(1);
    expect(pickLegToChange(two, { origin: null, destination: null, leg: "return" })).toBe(1);
    expect(() => pickLegToChange(two, { origin: null, destination: null, leg: null })).toThrow(/Say which one/);
  });
});

describe("reschedule pages (from the United recording)", () => {
  it("reads the payment page and the basket", () => {
    expect(readTotalPayable("Payment\nTotal Payable: 984,000.00 NGN\nPassword")).toBe(984000);
    expect(readTotalPayable("Total Payable: 0.00 NGN")).toBe(0);
    expect(readTotalPayable("Password")).toBeNull();
    const basket = "No. of Adults: 2\nAbuja to Lagos\nFlight No: UN0595\nFare Type: ECONOMY SAVER\nFare: 240,000.00 NGN";
    expect(ticketCabin(basket, 0)).toBe("ECONOMY");
    expect(passengerSeats(basket)).toBe(2);
  });
  it("picks the flight at the asked time", () => {
    expect(pickDepartureTime(["12:20"], null)).toBe("12:20");
    expect(pickDepartureTime(["12:20"], "12:00")).toBe("12:20");
    expect(() => pickDepartureTime(["17:45"], "15:45")).toThrow(/No flight at 15:45/);
    expect(pickDepartureTime(["07:10", "12:20"], "12:00")).toBe("12:20");
    expect(() => pickDepartureTime(["07:10", "12:20"], null)).toThrow(/Add the time/);
    expect(() => pickDepartureTime(["07:10", "12:20"], "16:00")).toThrow(/No flight at 16:00/);
  });
});

describe("no-show / flown tickets", () => {
  it("reads the surnames on the booking page", () => {
    expect(passengerSurnames("Passengers\nMR MUHAMMED ABDULWAHAB\nMRS SALISU IBRAHIM\n")).toEqual(["ABDULWAHAB", "IBRAHIM"]);
    expect(passengerSurnames("no names here")).toEqual([]);
  });
});

describe("times written any way", () => {
  it.each([
    ["20 Dec 730am", "07:30"],
    ["20 Dec 7 30pm", "19:30"],
    ["20 Dec 7 a.m.", "07:00"],
    ["20 Dec 0730hrs", "07:30"],
    ["20 Dec 730", "07:30"],
    ["20 Dec 2026 7 30", "07:30"],
    ["ABV-LOS 20th Dec, 1625 return", "16:25"],
    ["tomorrow 7", "07:00"],
    ["Friday 730", "07:30"],
    ["Dec 12 10am", "10:00"],
    ["22/12 10am", "10:00"],
    ["22 Dec 12pm", "12:00"],
  ])("%s", (text, time) => expect(writtenTime(text)?.time).toBe(time));
  it.each(["20 Dec", "20 Dec 2026", "Dec 20", "Tuesday 22", "22/12/2026", "ABV-LOS 22 Dec 26"])("no time in %s", (text) => expect(writtenTime(text)).toBeNull());
});
