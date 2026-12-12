import { describe, it, expect } from "@jest/globals";
import { readPageTotal } from "../VarsBookOnHold";

describe("readPageTotal", () => {
  it("reads the grand total under the itinerary", () => {
    expect(readPageTotal("Fare 120,000 NGN\nTaxes 33,000 NGN\nTotal Payable: 153,000 NGN")).toBe(153000);
    expect(readPageTotal("Flights Total 231000 NGN")).toBe(231000);
    expect(readPageTotal("Total NGN 185,000.01")).toBe(185000.01);
  });
  it("the largest total wins over a fare subtotal", () => {
    expect(readPageTotal("Total Fare 120,000 NGN\nTotal Taxes 33,000 NGN\nGrand Total 153,000 NGN")).toBe(153000);
  });
  it("nothing found", () => {
    expect(readPageTotal("Passenger details\nMr John Okafor")).toBeNull();
  });
});
