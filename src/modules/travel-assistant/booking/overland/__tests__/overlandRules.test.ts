import { describe, expect, it } from "@jest/globals";
import { cheapestFare, holdUntil, localPhone, paysSomething, pickFlight, readBookingPage, resultsUrl, type SeenFlight } from "../overlandRules";
import { bookingFromJob } from "../overlandJob";
import { fillLoneBirthDate, missingDetails, withAge, type BookingRequest } from "../../../../booking-desk/bookingRequest";

const flight = (departureTime: string, fares: [string, number][]): SeenFlight => ({ departureTime, number: "OF1199", fares: fares.map(([name, price], i) => ({ name, price, id: String(i) })) });
const job = { origin: "ABV", destination: "JAL", departureDate: "2027-01-05", returnDate: "2027-01-09", preferredDepartureTime: "", preferredReturnTime: null, cabinClass: "ECONOMY", returnCabinClass: null, title: "Mr", firstName: "John", lastName: "OKAFOR", phone: "08012345678", email: "a@b.com", additionalPassengers: [{ type: "INFANT", title: "Mr", firstName: "Baby", lastName: "OKAFOR", dateOfBirth: "2026-01-01" }, { type: "ADULT", title: "Mrs", firstName: "Ada", lastName: "OKAFOR", dateOfBirth: "1990-02-03" }], legs: [{ leadDateOfBirth: "1985-05-04" }] };
const request: BookingRequest = { airline: "OVERLAND", airlineText: null, origin: "AKR", destination: "ABV", date: "2027-01-05", time: null, returnDate: null, returnTime: null, cabin: "ECONOMY", passengers: [{ title: "Mr", firstName: "John", lastName: "OKAFOR" }], phone: "08012345678", email: "a@b.com" };

describe("Overland booking rules", () => {
  it("never takes a paying option for the hold", () => {
    const url = "https://www.overlandairways.com/controllers/itinerary/itinerary.php?action=";
    expect(paysSomething(`${url}process&terminal=-1&remarks=x`, null)).toBe(false);
    expect(paysSomething(`${url}paymentOptions`, null)).toBe(false);
    for (const pay of ["terminal=-3&dprtid=449", "terminal=355", "terminal=144", "terminal=0", "terminal=-4&hmbfee=2", "terminal=-1&hmbfee=2", "terminal=-1&dprtid=449", "terminal=-1&terminal=355", "x=1"]) expect(paysSomething(`${url}process&${pay}`, null)).toBe(true);
    expect(paysSomething("https://x/controllers/itinerary/itinerary.php", "action=process&terminal=355")).toBe(true);
  });
  it("picks the asked flight, or the only one", () => {
    const two = [flight("07:00", []), flight("11:35", [])];
    expect(pickFlight(two, "11:30")?.departureTime).toBe("11:35");
    expect(pickFlight(two, "15:00")).toBeNull();
    expect(pickFlight(two, null)).toBeNull();
    expect(pickFlight([two[1]!], null)?.departureTime).toBe("11:35");
  });
  it("takes the cheapest open fare of the cabin", () => {
    const f = flight("11:35", [["Economy Max", 300], ["Economy Flex", 280], ["Premium Flex", 250]]);
    expect(cheapestFare(f, "ECONOMY")?.price).toBe(280);
    expect(cheapestFare(f, "BUSINESS")?.price).toBe(250);
    expect(cheapestFare(flight("1", [["Premium Flex", 1]]), "ECONOMY")).toBeNull();
  });
  it("reads the hold time and the booking page", () => {
    expect(holdUntil("Booking will be held until 24/12/2026 9:06 (West Africa Time)")).toBe("24Dec26 09:06");
    expect(readBookingPage("Booking ref: 29977E62 Booking Status: Pending Flights 11:35 ₦ 280571.4 Total ₦ 280571.4 (Remaining amount ₦ 280571.4)")).toEqual({ ref: "29977E62", status: "Pending", total: 280571.4 });
  });
  it("writes Nigerian numbers without the country code", () => {
    for (const p of ["08012345678", "+234 801 234 5678", "2348012345678", "+23408012345678"]) expect(localPhone(p)).toBe("8012345678");
    expect(localPhone("+44 7700 900123")).toBeNull();
  });
  it("reads a job back: adults first, every birth date, Overland's own airport code", () => {
    const b = bookingFromJob(job);
    expect(b.time).toBeNull();
    expect(b.passengers.map((p) => p.dateOfBirth)).toEqual(["1985-05-04", "1990-02-03", "2026-01-01"]);
    expect(resultsUrl(b)).toBe("https://www.overlandairways.com/flight-results/ABV-DNJA0/2027-01-05/2027-01-09/2/0/1");
    expect(b.passengers.map((p) => p.nin)).toEqual([null, null, null]);
    expect(bookingFromJob({ ...job, legs: [{ leadDateOfBirth: "1985-05-04", leadNin: "345678" }] }).passengers[0]!.nin).toBe("345678");
    expect(() => bookingFromJob({ ...job, legs: null })).toThrow(/date of birth of John OKAFOR/);
  });
});

describe("dates of birth for Overland", () => {
  it("asks for a child's or infant's, never an adult's", () => {
    expect(missingDetails(request).join()).not.toMatch(/date of birth/);
    expect(missingDetails({ ...request, passengers: [...request.passengers, { ...request.passengers[0]!, firstName: "Baby", type: "INFANT" }] }).join()).toMatch(/date of birth for Baby OKAFOR/);
    expect(missingDetails({ ...request, airline: "ARIK" })).toEqual([]);
  });
  it("takes one sent on its own, never the travel date", () => {
    expect(fillLoneBirthDate(request, "B overland akr abv 05/01/2027\nMr John OKAFOR").passengers[0]!.dateOfBirth).toBeUndefined();
    expect(fillLoneBirthDate(request, "travel 5 Jan 2027\n04/05/1985").passengers[0]!.dateOfBirth).toBe("1985-05-04");
    expect(fillLoneBirthDate(request, "DOB: 4 May 85").passengers[0]!.dateOfBirth).toBe("1985-05-04");
    expect(fillLoneBirthDate({ ...request, airline: "ARIK" }, "DOB 04/05/1985").passengers[0]!.dateOfBirth).toBeUndefined();
  });
  it("keeps an adult an adult", () => {
    expect(withAge(request.passengers[0]!, "male", "1985-05-04", "2027-01-05")).toEqual({ ...request.passengers[0], dateOfBirth: "1985-05-04" });
  });
});
