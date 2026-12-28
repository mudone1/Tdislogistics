import { describe, expect, it } from "@jest/globals";
import { combinePlans, readSeatsShort, seatPlan, SeatsShortError } from "../SeatsShortError";
import { cabinFares, cheapestClass } from "../valuejet/kiuTerminal";
import { fareCabin } from "../vars-platform/VarsBookOnHold";

describe("seat rules", () => {
  it("cheapest fare takes everyone: book it", () => {
    expect(seatPlan([{ seats: 5 }, { seats: 9 }], 4)).toEqual({ kind: "ok", index: 0 });
    expect(seatPlan([{ seats: 0 }, { seats: 9 }], 4)).toEqual({ kind: "ok", index: 1 }); // closed one skipped
    expect(seatPlan([{ seats: null }], 4)).toEqual({ kind: "ok", index: 0 }); // count not shown
  });
  it("cheapest fare short, cabin has room: split", () => {
    expect(seatPlan([{ seats: 2 }, { seats: 9 }], 4)).toEqual({ kind: "split", count: 2 });
  });
  it("cabin short: book nothing", () => {
    expect(seatPlan([{ seats: 0 }, { seats: 2 }], 3)).toEqual({ kind: "cabin", count: 2 });
    expect(seatPlan([{ seats: 0 }], 1)).toEqual({ kind: "cabin", count: 0 });
  });
  it("round trip: a short cabin on any leg wins, else the smallest split", () => {
    expect(() => combinePlans([{ kind: "split", count: 2 }, { kind: "cabin", count: 1 }], "ECONOMY")).toThrow(/SEATS_SHORT:cabin:1:ECONOMY/);
    expect(() => combinePlans([{ kind: "split", count: 3 }, { kind: "split", count: 2 }], "ECONOMY")).toThrow(/SEATS_SHORT:split:2:ECONOMY/);
    expect(() => combinePlans([{ kind: "ok", index: 0 }], "ECONOMY")).not.toThrow();
  });

  it("one adult with children: never split, all on the cheapest fare that takes them (TDIS, 2026-12-28)", () => {
    const arik = [{ seats: 0 }, { seats: 1 }, { seats: 9 }]; // S1, Y9 on W3-761
    expect(seatPlan(arik, 3, 1)).toEqual({ kind: "ok", index: 2 });
    expect(seatPlan(arik, 1, 1)).toEqual({ kind: "ok", index: 1 });
    expect(seatPlan(arik, 3, 2)).toEqual({ kind: "split", count: 1 }); // two adults: as before
    // No single fare has a seat for all three: nothing is booked.
    expect(seatPlan([{ seats: 1 }, { seats: 2 }], 3, 1)).toEqual({ kind: "cabin", count: 2 });
  });
  it("the marker survives the trip through the job's error message", () => {
    const msg = `Booking failed: ${new SeatsShortError("split", 2, "PREMIUM").message}`;
    expect(readSeatsShort(msg)).toEqual({ kind: "split", count: 2, cabin: "PREMIUM" });
    expect(readSeatsShort("Login failed")).toBeNull();
  });
});

describe("ValueJet classes by cabin", () => {
  const classes = "J2 CC W9 D5 S9 B9 H9 K7 L2 MC NC OC QC TC";
  it("economy is S and below, cheapest first", () => {
    expect(cabinFares(classes).filter((f) => f.seats > 0).map((f) => f.code)).toEqual(["L", "K", "H", "B", "S"]);
    expect(seatPlan(cabinFares(classes), 4)).toEqual({ kind: "split", count: 2 }); // L has 2
    expect(cheapestClass(classes, 2)).toBe("L");
  });
  it("premium D before W, business C before J", () => {
    expect(cabinFares(classes, "PREMIUM")).toEqual([{ code: "D", seats: 5 }, { code: "W", seats: 9 }]);
    expect(cabinFares(classes, "BUSINESS")).toEqual([{ code: "C", seats: 0 }, { code: "J", seats: 2 }]);
    expect(seatPlan(cabinFares(classes, "BUSINESS"), 3)).toEqual({ kind: "cabin", count: 2 });
  });
});

describe("VARS fare cabins", () => {
  it("names to cabins", () => {
    expect(fareCabin("Economy Promo")).toBe("ECONOMY");
    expect(fareCabin("Economy Saver")).toBe("ECONOMY");
    expect(fareCabin("Premium Economy Flex")).toBe("PREMIUM");
    expect(fareCabin("Business Flex")).toBe("BUSINESS");
    expect(fareCabin("FIRST CLASS")).toBe("BUSINESS");
  });
});
