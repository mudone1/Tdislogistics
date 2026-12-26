import { cabinOf, contactsOnPage, handRequest, onTicket, passengersOnPage, phoneOnPage, varsFlightsOnPage, varsState, type PnrFlight, type PnrOnSite } from "../rebookByHand";

const now = new Date("2026-12-26T13:00:00Z");
const crane = [{ headers: ["", "Surname", "Name", "G", "Birth date", "Pax Type", "FF"], rows: [["", "BELLO", "MUSA", "Mr", "01/08/1980", "Adult", ""], ["", "BELLO", "ADA", "Miss", "12/03/2020", "Child", ""]] }];
const vars = [
  { headers: ["Flight no.", "Route", "Departs", "Arrives", "Class", "Flight Status"], rows: [["UN0544", "ABV - CHE", "11:30 Sun, 27 Dec 2026", "12:30", "K", "Confirmed"], ["UN0643", "CHE - ABV", "16:30 Sat, 02 Jan 2027", "17:30", "H", "Confirmed"]] },
  { headers: ["", "Title", "First Name", "Surname", "Pax Type", "Age"], rows: [["1.1", "MISS", "ADA", "BELLO", "Adult", ""]] },
  { headers: ["", "Pax", "Type", "Details"], rows: [["", "1", "E-mail Address", "NAME@EXAMPLE.COM"], ["", "1", "Mobile Phone Number", "+2348000000000"], ["", "", "", ""]] },
];

describe("reading a PNR page", () => {
  it("Crane: people and contacts", () => {
    expect(passengersOnPage(crane)).toEqual([
      { title: "Mr", firstName: "MUSA", lastName: "BELLO", dateOfBirth: "1980-08-01" },
      { title: "Miss", firstName: "ADA", lastName: "BELLO", type: "CHILD", dateOfBirth: "2020-03-12" },
    ]);
    expect(contactsOnPage("Contact Person : Musa\nTelephone: (00) 234 800 0000000\nEmail: name@example.com\nUser Name: X", crane)).toEqual({ phone: "08000000000", email: "name@example.com" });
    expect(contactsOnPage("Telephone:\nEmail:\nUser Name: X", crane)).toEqual({ phone: null, email: null });
  });
  it("phones", () => {
    expect(phoneOnPage("(00) 234 803 000 0000")).toBe("08030000000");
    expect(phoneOnPage("08030000000")).toBe("08030000000");
    expect(phoneOnPage("12")).toBeNull();
  });
  it("United's lists", () => {
    expect(passengersOnPage(vars)).toEqual([{ title: "Miss", firstName: "ADA", lastName: "BELLO" }]);
    expect(contactsOnPage("", vars).email).toBe("name@example.com");
    expect(varsFlightsOnPage(vars)).toEqual([
      { from: "ABV", to: "CHE", date: "2026-12-27", time: "11:30", cls: "K", status: "Confirmed" },
      { from: "CHE", to: "ABV", date: "2027-01-02", time: "16:30", cls: "H", status: "Confirmed" },
    ]);
  });
  it("United: on hold, expired, paid", () => {
    const text = "This booking is on a ticket time limit which expires 26-Dec-2026 13:32";
    expect(varsState(text, [{ status: "Confirmed" }], new Date("2026-12-26T12:00:00Z"))).toEqual({ state: "on_hold", until: "2026-12-26T12:32:00.000Z" });
    expect(varsState(text, [{ status: "Confirmed" }], now).state).toBe("ready");
    expect(varsState("held until 26Dec26 13:32 (ABV)", [], now).state).toBe("ready");
    expect(varsState("", [{ status: "Confirmed" }], now).state).toBe("issued");
    expect(varsState("", [], now).state).toBe("ready");
  });
});

describe("the request", () => {
  const site = (over: Partial<PnrOnSite> = {}): PnrOnSite => ({ state: "ready", until: null, passengers: [{ title: "Mr", firstName: "MUSA", lastName: "BELLO" }], phone: "08030000000", email: "name@example.com", flights: [], ...over });
  const flight: PnrFlight = { from: "ABV", to: "LOS", date: "2026-12-28", time: "12:45", cls: "L", baggageKg: 20 };
  it("Arik one-way: the same PNR, the flight from the picture (printed once per passenger)", () => {
    expect(handRequest("ARIK", site(), [flight, { ...flight }], null, now)).toMatchObject({ status: "ready", samePnr: true, request: { origin: "ABV", destination: "LOS", date: "2026-12-28", time: "12:45", returnDate: null, cabin: "ECONOMY", phone: "08030000000" } });
  });
  it("a return is a new booking", () => {
    const back = { ...flight, from: "LOS", to: "ABV", date: "2027-01-03", time: "09:00" };
    expect(handRequest("ARIK", site(), [flight, back], null, now)).toMatchObject({ status: "ready", samePnr: false, request: { returnDate: "2027-01-03", returnTime: "09:00" } });
  });
  it("business stays business; an unknown letter is asked for, never guessed", () => {
    expect(cabinOf("ARIK", { ...flight, cls: "D", baggageKg: 25 })).toBe("BUSINESS");
    expect(cabinOf("UNITED", flight)).toBeNull();
    expect(handRequest("UNITED", site({ flights: [flight] }), [], null, now)).toEqual({ status: "cabin" });
    expect(handRequest("UNITED", site({ flights: [flight] }), [], "PREMIUM", now)).toMatchObject({ status: "ready", samePnr: false, request: { cabin: "PREMIUM" } });
  });
  it("a United picture has no year: the next such day", () => {
    expect(handRequest("UNITED", site(), [{ ...flight, date: "2026-01-02" }], "ECONOMY", now)).toMatchObject({ request: { date: "2027-01-02" } });
  });
  it("paid, valid, gone or incomplete: never booked", () => {
    expect(handRequest("ARIK", site({ state: "issued" }), [flight], null, now)).toEqual({ status: "issued" });
    expect(handRequest("ARIK", site({ state: "on_hold", until: "x" }), [flight], null, now)).toEqual({ status: "valid", until: "x" });
    expect(handRequest("ARIK", site(), [{ ...flight, date: "2026-12-25" }], null, now)).toEqual({ status: "departed" });
    expect(handRequest("ARIK", site({ phone: null, passengers: [{ title: null, firstName: "ADA", lastName: "BELLO" }] }), [flight], null, now)).toEqual({ status: "need", missing: ["title for ADA BELLO", "phone number"] });
    expect(handRequest("ARIK", site(), [], null, now)).toEqual({ status: "need", missing: ["the flight"] });
    const other = { ...flight, from: "LOS", to: "ENU" };
    expect(handRequest("ARIK", site(), [flight, other], null, now)).toMatchObject({ status: "need" });
  });
  it("the PNR must be the tagged ticket's", () => {
    expect(onTicket(site().passengers, ["BEL LO"])).toBe(true);
    expect(onTicket(site().passengers, ["OKAFOR"])).toBe(false);
  });
});
