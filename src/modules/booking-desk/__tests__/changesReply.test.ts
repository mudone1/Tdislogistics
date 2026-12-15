import { describe, it, expect } from "@jest/globals";
import { mergeBookingRequest, type BookingRequest } from "../bookingRequest";
import { parseNamesJson } from "../passengerNamesFromImage";

const base: BookingRequest = {
  airline: "UNITED",
  airlineText: null,
  origin: "ABV",
  destination: "LOS",
  date: "2026-12-16",
  time: "07:00",
  returnDate: null,
  returnTime: null,
  cabin: "ECONOMY",
  passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }] as BookingRequest["passengers"],
  phone: "08031234567",
  email: "john@example.com",
};
const empty: BookingRequest = { ...base, airline: null, origin: null, destination: null, date: null, time: null, passengers: [], phone: null, email: null };

describe("a reply's new details replace the earlier request's", () => {
  it("new date only: everything else kept", () => {
    expect(mergeBookingRequest(base, { ...empty, date: "2026-12-20" }, "B 20 Dec")).toEqual({ ...base, date: "2026-12-20" });
  });
  it("new route, date and time", () => {
    const m = mergeBookingRequest(base, { ...empty, origin: "PHC", destination: "ABV", date: "2026-12-21", time: "16:00" }, "PHC to ABV 21 Dec 4pm");
    expect(m).toMatchObject({ origin: "PHC", destination: "ABV", date: "2026-12-21", time: "16:00", passengers: base.passengers, phone: base.phone, airline: "UNITED" });
  });
  it("new airline", () => {
    expect(mergeBookingRequest(base, { ...empty, airline: "ENUGU" }, "Enugu Air").airline).toBe("ENUGU");
  });
  it("new names replace the old ones", () => {
    const names = [{ title: "Mrs", firstName: "Ngozi", lastName: "Eze" }] as BookingRequest["passengers"];
    expect(mergeBookingRequest(base, { ...empty, passengers: names }, "Mrs Ngozi Eze").passengers).toEqual(names);
  });
  it("cabin changes only when the reply names one", () => {
    expect(mergeBookingRequest({ ...base, cabin: "BUSINESS" }, { ...empty, cabin: "ECONOMY" }, "20 Dec").cabin).toBe("BUSINESS");
    expect(mergeBookingRequest(base, { ...empty, cabin: "BUSINESS" }, "business 20 Dec").cabin).toBe("BUSINESS");
  });
});

describe("names read from a ticket or ID card picture", () => {
  it("one line per passenger, title first", () => {
    expect(parseNamesJson('{"passengers":[{"title":"MR","name":"John Chukwuemeka OKAFOR"},{"title":null,"name":"Amina Bello"}]}')).toEqual([
      "Mr John Chukwuemeka OKAFOR",
      "Amina Bello",
    ]);
  });
  it("nothing readable: no names", () => {
    expect(parseNamesJson("not json")).toEqual([]);
    expect(parseNamesJson('{"passengers":[]}')).toEqual([]);
  });
});
