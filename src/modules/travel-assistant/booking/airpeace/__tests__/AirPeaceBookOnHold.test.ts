import { describe, expect, it } from "@jest/globals";
import { agentUserName, businessClasses, cheapestOpenClass, craneTitle, localPhone, parseClassRow, pickFlight, planPassengers, readHoldPage } from "../AirPeaceBookOnHold";

// Texts as the portal showed them on 2026-12-21 (test hold 1M2DH6).
const rows = [
  "Class Y Fare Basis YOWDOM Seat Availability 9 Baggage Allowance 20KG from 240,200.00 NGN",
  "Class T\nFare Basis\nTOWDOM\nSeat Availability\n9\nBaggage Allowance\n20KG\nfrom116,400.00 NGN",
  "Class N Fare Basis NOWDOM Seat Availability 2 Baggage Allowance 20KG from 125,900.00 NGN",
  "Class V Fare Basis VOWDOM Seat Availability C Baggage Allowance 20KG from 106,900.00 NGN",
].map(parseClassRow);

describe("Air Peace book on hold", () => {
  it("reads the class rows; a closed class has no seats", () => {
    expect(rows[1]).toEqual({ cls: "T", basis: "TOWDOM", seats: 9, price: 116400, priceText: "116,400.00 NGN" });
    expect(rows[3]?.seats).toBe(0);
  });

  it("picks the cheapest class with a seat for everyone", () => {
    const all = rows.filter((r): r is NonNullable<typeof r> => r != null);
    expect(cheapestOpenClass(all, 1)?.cls).toBe("T");
    expect(cheapestOpenClass(all, 10)).toBeNull();
    const withBusiness = [...all, parseClassRow("Class J Fare Basis JOWDOM Seat Availability 9 Baggage Allowance 30KG from 335,500.00 NGN")!, parseClassRow("Class C Fare Basis COWDOM Seat Availability 7 Baggage Allowance 30KG from 287,800.00 NGN")!];
    expect(cheapestOpenClass(withBusiness, 1, "ECONOMY")?.cls).toBe("T");
    expect(cheapestOpenClass(withBusiness, 1, "BUSINESS")?.cls).toBe("C");
    expect(cheapestOpenClass(withBusiness, 8, "BUSINESS")?.cls).toBe("J");
  });

  it("picks the flight at the asked time, else the cheapest", () => {
    const f = (no: string, t: string, fare: number) => ({ flightNo: no, from: "LOS", to: "ABV", stops: 0, departs: `2027-01-20T${t}`, arrives: "", fare, currency: "NGN" });
    const flights = [f("P4-7120", "06:30", 116400), f("P4-7124", "07:00", 116400), f("P4-7130", "16:30", 99000)];
    expect(pickFlight(flights, "7am")?.flightNo).toBe("P4-7124");
    expect(pickFlight(flights, "16:30")?.flightNo).toBe("P4-7130");
    expect(pickFlight(flights, "09:00")).toBeNull();
    expect(pickFlight(flights)?.flightNo).toBe("P4-7130");
  });

  it("reads the PNR, total and time limit (Lagos time)", () => {
    const text = "Flight Detail\nTDIS TEST | MR | Adult | 1M2DH6\nTOTAL\n122,100.00 NGN\nTicket Time Limit 21.Dec.2026 - 22:59\nPayment Method - Total Amount : 122100.0 NGN";
    expect(readHoldPage(text)).toEqual({ pnr: "1M2DH6", total: 122100, timeLimit: "2026-12-21T21:59:00.000Z" });
    expect(readHoldPage("OTAIGBE ISIMELO ELO | Child | CHLD | 1M2077\nTicket Time Limit 20.Dec.2026 - 22:19").pnr).toBe("1M2077");
  });

  it("titles and phone", () => {
    expect(craneTitle("Mrs")).toEqual({ title: "MRS", gender: "F" });
    expect(craneTitle("Ms")).toEqual({ title: "MISS", gender: "F" });
    expect(craneTitle("Mr.")).toEqual({ title: "MR", gender: "M" });
    expect(localPhone("+234 814 684 1993")).toBe("8146841993");
    expect(localPhone("08146841993")).toBe("8146841993");
  });

  it("checks the passengers before any browser opens", () => {
    const base = { origin: "LOS", destination: "ABV", departureDate: "2027-01-20", fareClassPreference: ["", ""] as [string, string], passenger: { title: "Mr", firstName: "A", lastName: "B", mobileNumber: "", email: "" } };
    const plan = planPassengers({ ...base, additionalPassengers: [{ type: "CHILD", title: "Miss", firstName: "C", lastName: "B", dateOfBirth: "2020-03-12" }, { type: "INFANT", title: "Mstr", firstName: "D", lastName: "B", dateOfBirth: "2025-06-05" }] });
    expect([plan.adults.length, plan.children.length, plan.infants.length, plan.seats]).toEqual([1, 1, 1, 2]);
    expect(() => planPassengers({ ...base, additionalPassengers: [{ type: "CHILD", title: "Miss", firstName: "C", lastName: "B" }] })).toThrow(/date of birth for C B/);
    expect(() => planPassengers({ ...base, additionalPassengers: [{ type: "INFANT", title: "Mstr", firstName: "D", lastName: "B", dateOfBirth: "2025-06-05" }, { type: "INFANT", title: "Miss", firstName: "E", lastName: "B", dateOfBirth: "2025-06-05" }] })).toThrow(/Each infant needs an adult/);
    expect(() => planPassengers({ ...base, returnDate: "2027-01-23", cabinClass: "ECONOMY", returnCabinClass: "BUSINESS" })).toThrow(/different cabin each way/);
    expect(planPassengers({ ...base, returnDate: "2027-01-23", cabinClass: "BUSINESS" }).cabin).toBe("BUSINESS");
  });

  it("Aero and Arik class rows; Ibom's W, P, R are not economy (2026-12-21)", () => {
    expect(parseClassRow("Class K Ref. Code KOWDWE GAV 7 Baggage Allowance 20KG from 153,888.00 NGN")).toEqual({ cls: "K", basis: "KOWDWE", seats: 7, price: 153888, priceText: "153,888.00 NGN" });
    expect(parseClassRow("Class N Ref. Code NOWDMC GAV C Baggage Allowance 20KG from 100,988.00 NGN")!.seats).toBe(0);
    const ibom = ["Class W Fare Basis WRTDOM Seat Availability 3 Baggage Allowance 30KG from 352,500.00 NGN", "Class Y Fare Basis YRTDOM Seat Availability 2 Baggage Allowance 20KG from 200,100.00 NGN"].map((t) => parseClassRow(t)!);
    expect(cheapestOpenClass(ibom, 3, "ECONOMY", businessClasses("IBOM"))).toBeNull();
    expect(cheapestOpenClass(ibom, 2, "ECONOMY", businessClasses("IBOM"))!.cls).toBe("Y");
    expect(cheapestOpenClass(ibom, 3, "ECONOMY", businessClasses("AERO"))!.cls).toBe("W");
  });

  it("names the airline in its messages", () => {
    const child = { type: "CHILD" as const, title: "Miss", firstName: "Amina", lastName: "Okafor" };
    expect(() => planPassengers({ origin: "LOS", destination: "ABV", departureDate: "2027-01-20", passenger: { title: "Mr", firstName: "A", lastName: "B", mobileNumber: "", email: "" }, additionalPassengers: [child] } as never, "Arik Air")).toThrow(/^Arik Air needs the date of birth/);
  });

  it("reads the signed-in agent from the header", () => {
    expect(agentUserName("User Full Name :\nMohammed Bidemi\nUser Name : A025AA15\nUser Code : Mo")).toBe("A025AA15");
    expect(agentUserName("Login")).toBeNull();
  });
});

describe("sign-in messages name the airline (2026-12-22)", () => {
  it("Ibom, not Air Peace", async () => {
    const { requireSignedIn } = await import("../savedSession");
    expect(() => requireSignedIn("sign-in", "Ibom Air")).toThrow("Ibom Air needs a staff member to sign in again.");
    expect(() => requireSignedIn("sign-in")).toThrow("Air Peace needs a staff member to sign in again.");
  });
});

describe("an adult's date of birth when none is given (TDIS, 2026-12-22)", () => {
  it("is a real day from 1980 to 1990", async () => {
    const { adultBirthDate } = await import("../AirPeaceBookOnHold");
    expect(adultBirthDate(() => 0)).toBe("1980-01-01");
    expect(adultBirthDate(() => 0.999999)).toBe("1990-12-31");
    for (let i = 0; i < 200; i++) expect(adultBirthDate()).toMatch(/^19(8\d|90)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  });
});

describe("the hold picture waits for the page (TDIS, 2026-12-22)", () => {
  it("settled is exported for the picture and the results", async () => {
    const mod = await import("../AirPeaceBookOnHold");
    expect(typeof mod.settled).toBe("function");
  });
});

describe("hold pages of Aero and Arik (2026-12-22)", () => {
  it("time limit with the month as a number, small letters", async () => {
    const { readHoldPage } = await import("../AirPeaceBookOnHold");
    expect(readHoldPage("Ticket time limit 23.12.2026 - 00:57").timeLimit).toBe("2026-12-22T23:57:00.000Z");
    expect(readHoldPage("Ticket Time Limit 21.Dec.2026 - 22:59").timeLimit).toBe("2026-12-21T21:59:00.000Z");
  });
  it("a PNR beside ADULT or after PNR:", async () => {
    const { readHoldPage } = await import("../AirPeaceBookOnHold");
    expect(readHoldPage("BELLO ADA | MRS | ADULT | QXKZTB").pnr).toBe("QXKZTB");
    expect(readHoldPage("Booking done. PNR : AB12CD").pnr).toBe("AB12CD");
    // Aero's page, 2026-12-22 (PNR 198483)
    const aero = readHoldPage("Flight Detail ABDULLATEEF BELLOOLADAYO | MR | ADLT | 198483 From/To Carrier Code ... TOTAL 128,732.00 NGN ... Ticket time limit 23.12.2026 - 01:05 SSR BUTTONS Payment Method - Total Amount : 128732.0 NGN INVOICE");
    expect(aero).toEqual({ pnr: "198483", total: 128732, timeLimit: "2026-12-23T00:05:00.000Z" });
    expect(readHoldPage("ADA BELLO | MISS | CHLD | 198483").pnr).toBe("198483");
  });
});
