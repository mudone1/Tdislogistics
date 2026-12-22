import { describe, expect, it } from "@jest/globals";
import { bookingSeats, readExchangeTotal, readTicketLegs, rescheduleFare } from "../CraneReschedule";
import type { ClassRow } from "../craneFares";

const row = (cls: string, seats: number, price: number): ClassRow => ({ cls, basis: `${cls}OWDOM`, seats, price, priceText: `${price.toLocaleString("en-US")}.00 NGN`, baggageKg: 20 });
// ABV-LOS 25 Dec, as in the TDIS recording (2026-12-22).
const rows = [row("Y", 9, 240200), row("N", 9, 125900), row("T", 9, 116400), row("V", 0, 106900), row("X", 0, 102100), row("J", 5, 335500)];

describe("Crane reschedule (TDIS, 2026-12-22)", () => {
  it("keeps the ticket's class when it has seats", () => {
    expect(rescheduleFare(rows, "N", 1)?.cls).toBe("N");
  });
  it("goes up to the next open class, never down", () => {
    const full = rows.map((r) => (r.cls === "N" ? { ...r, seats: 0 } : r));
    expect(rescheduleFare(full, "N", 1)?.cls).toBe("Y"); // T is open and cheaper: not taken
    expect(rescheduleFare(full, "V", 1)?.cls).toBe("T");
    expect(rescheduleFare(rows.map((r) => (r.cls === "Y" || r.cls === "J" ? { ...r, seats: 0 } : r)), "Y", 1)).toBeNull();
  });
  it("counts every passenger's seat", () => {
    const two = rows.map((r) => (r.cls === "N" ? { ...r, seats: 1 } : r));
    expect(rescheduleFare(two, "N", 2)?.cls).toBe("Y");
  });
  it("stops when the class isn't sold on the new flight", () => {
    expect(() => rescheduleFare(rows, "Q", 1)).toThrow(/Class Q/);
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
