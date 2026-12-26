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
