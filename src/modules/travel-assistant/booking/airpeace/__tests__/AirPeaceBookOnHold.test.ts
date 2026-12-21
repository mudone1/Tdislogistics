import { describe, expect, it } from "@jest/globals";
import { cheapestOpenClass, craneTitle, localPhone, parseClassRow, pickFlight, readHoldPage } from "../AirPeaceBookOnHold";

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
});
