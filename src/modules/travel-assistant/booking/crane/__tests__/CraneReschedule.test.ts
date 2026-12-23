import { describe, expect, it } from "@jest/globals";
import { bookingSeats, flightsAtTime, readExchangeTotal, readPaymentAmount, readTicketBasis, readTicketLegs, rescheduleFare } from "../CraneReschedule";
import type { ClassRow } from "../craneFares";

const row = (cls: string, seats: number, price: number): ClassRow => ({ cls, basis: `${cls}OWDOM`, seats, price, priceText: `${price.toLocaleString("en-US")}.00 NGN`, baggageKg: 20 });
// ABV-LOS 25 Dec, as in the TDIS recording (2026-12-22).
const rows = [row("Y", 9, 240200), row("N", 9, 125900), row("T", 9, 116400), row("V", 0, 106900), row("X", 0, 102100), { ...row("J", 5, 335500), baggageKg: 30 }];
const closed = (...cls: string[]) => rows.map((r) => (cls.includes(r.cls) ? { ...r, seats: 0 } : r));
const pick = (list: ClassRow[], cls: string, seats = 1, basis?: string) => {
  const c = rescheduleFare(list, { cls, basis }, seats, "AIRPEACE");
  return c.kind === "ok" ? c.row.cls : `${c.kind} ${c.cabin}`;
};
// Arik W3-725 ABV-LOS 24 Dec, as in the TDIS recording (2026-12-23), plus its business.
const arik = [["Y", "YOWDMSK", 9, 390571], ["Y", "YOWDMSP", 9, 247714], ["Y", "YOWDMPK", 9, 200095], ["S", "SOWDMSE", 1, 171524], ["B", "BOWDMSE", 5, 162000], ["J", "JOWDMA", 4, 286310], ["C", "COWDMA", 2, 276786], ["D", "DOWDMA", 0, 238690]].map(
  ([cls, basis, seats, price]) => ({ ...row(cls as string, seats as number, price as number), basis: basis as string, baggageKg: "JCD".includes(cls as string) ? 30 : 20 })
);

describe("Crane reschedule (TDIS, 2026-12-22)", () => {
  it("keeps the ticket's class when it has seats", () => {
    expect(pick(rows, "N")).toBe("N");
  });
  it("goes up to the next cheapest economy, never down", () => {
    expect(pick(closed("N"), "N")).toBe("Y"); // T is open and cheaper: not taken
    expect(pick(rows, "V")).toBe("T");
    expect(pick(closed("Y"), "Y")).toBe("lower ECONOMY"); // only cheaper ones: the control room decides
  });
  it("counts every passenger's seat", () => {
    expect(pick(rows.map((r) => (r.cls === "N" ? { ...r, seats: 1 } : r)), "N", 2)).toBe("Y");
  });
  it("never moves an economy ticket to business: says there's no economy", () => {
    expect(pick(closed("Y", "N", "T"), "N")).toBe("none ECONOMY");
  });
  it("takes the ticket's own fare code when a class has several", () => {
    const own = rescheduleFare(arik, { cls: "Y", basis: "YOWDMSP" }, 1, "ARIK");
    expect(own).toMatchObject({ kind: "ok", row: { basis: "YOWDMSP" } });
    expect(rescheduleFare(arik, { cls: "Y", basis: null }, 1, "ARIK")).toMatchObject({ row: { basis: "YOWDMPK" } });
    expect(rescheduleFare(arik, { cls: "S", basis: "SOWDMSE" }, 2, "ARIK")).toMatchObject({ row: { basis: "YOWDMPK" } });
  });
  it("keeps a business ticket in business", () => {
    expect(rescheduleFare(arik, { cls: "J" }, 1, "ARIK")).toMatchObject({ row: { cls: "J" } });
    expect(rescheduleFare(arik, { cls: "D" }, 1, "ARIK")).toMatchObject({ row: { cls: "C" } });
    expect(rescheduleFare(arik.map((r) => ("JC".includes(r.cls) ? { ...r, seats: 0 } : r)), { cls: "D" }, 1, "ARIK")).toEqual({ kind: "none", cabin: "BUSINESS" });
  });
  it("takes the cabin's cheapest when the class isn't on the new flight", () => {
    expect(pick(rows, "Q")).toBe("T");
    expect(pick(rows, "C")).toBe("J");
  });
  it("reads the ticket's fare code on the Change Flight page", () => {
    const page = "Change Flight\n23-DEC-26 W3-725-Y ABV-LOS 12:05-13:20 HK YOWDMPK\nFrom :";
    expect(readTicketBasis(page, { flight: "W3725", cls: "Y", date: "23/12/2026" })).toBe("YOWDMPK");
    expect(readTicketBasis(page, { flight: "W3721", cls: "Y", date: "23/12/2026" })).toBeNull();
  });
  it("finds the flight for the asked time", () => {
    const day = ["08:35", "12:05", "18:05", "18:05"].map((t, i) => ({ n: i, departs: `2026-12-24T${t}:00` }));
    expect(flightsAtTime(day, "12:00").map((f) => f.n)).toEqual([1]); // "12pm"
    expect(flightsAtTime(day, "18:05").map((f) => f.n)).toEqual([2, 3]);
    expect(flightsAtTime(day, "15:00")).toEqual([]);
    expect(flightsAtTime(day, null)).toEqual([]);
  });
  it("reads Arik's amount to pay", () => {
    expect(readExchangeTotal("OD penalty\t\t\t-\tNGN 15,000.00\tADC\tNGN 15,000.00\nTOTAL\t\t\t\t\tADC\tNGN 15,000.00")).toBe(15000);
    expect(readPaymentAmount("Payment Method - Total Amount : 15000.0 NGN")).toBe(15000);
    expect(readPaymentAmount("Payment Method")).toBeNull();
  });
  it("reads the change's TOTAL, not the fare box", () => {
    const page = "Item\t±\tExchanged\t±\tNew\t=\tTOTAL\nFare\t\tNGN 71,900.00\t-\tNGN 71,900.00\t\tNGN 0.00\nChange Fee\t\t\t\t0.00\t\t0.00\nTOTAL\t\t\t\t\t\tNGN 0.00\nTOTAL\n252,100.00 NGN\nTOTAL 252,100.00 NGN";
    expect(readExchangeTotal(page)).toBe(0);
    expect(readExchangeTotal("TOTAL\t\t\t\t\t\tNGN 15,000.00\nTOTAL\t\t\t\t\t\tNGN 15,000.00")).toBe(30000);
    expect(readExchangeTotal("nothing here")).toBeNull();
  });
  it("reads the flights on the booking", () => {
    const legs = readTicketLegs([
      { cells: ["", "P47130", "Lagos", "Abuja", "N", "22/12/2026", "Tue", "16:30", "17:50", "0", "E190-100", "HK", "", "11A", "A", "RZ"], hasBox: true },
      { cells: ["Surname", "Name"], hasBox: false },
    ]);
    expect(legs).toEqual([{ flight: "P47130", route: "LOS-ABV", cls: "N", date: "22/12/2026", time: "16:30", hasBox: true }]);
  });
  it("counts the seats", () => {
    expect(bookingSeats("Status Ticketed PNR\n1Adult")).toBe(1);
    expect(bookingSeats("2Adult 1Child 1Infant")).toBe(3);
  });
});
