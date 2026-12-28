import { describe, expect, it } from "@jest/globals";
import { payFailure, payNowOf, readTotalPayable, shownAsPaid, withPayNow } from "../payNow";

describe("instant payment", () => {
  it("pays only with an approved total on the job", () => {
    expect(payNowOf(null)).toBeNull();
    expect(payNowOf([{ origin: "LOS" }])).toBeNull();
    for (const total of ["160000", 0, -5, NaN, null]) expect(payNowOf([{ payNow: { total } }])).toBeNull();
    expect(payNowOf(withPayNow([{ origin: "LOS" }, { origin: "ABV" }], 160000))).toEqual({ total: 160000 });
  });
  it("reads the total Next would charge, as each airline writes it", () => {
    expect(readTotalPayable("Flights Total: 1 NGN\nTotal Payable: 126,000.00 NGN")).toBe(126000);
    expect(readTotalPayable("Total Payable: 116,301 NGN")).toBe(116301);
    expect(readTotalPayable("Total Payable: 195,000.01 NGN")).toBe(195000.01);
    expect(readTotalPayable("Flights Total: 126,000 NGN")).toBeNull();
  });
  it("a hold is not a paid ticket", () => {
    expect(shownAsPaid("Manage My Booking\nPayment Summary\nInvoice\n28DEC26\n231000 NGN\npowered by")).toBe(true);
    expect(shownAsPaid("No Ticket\nPayment Summary\nInvoice\n28DEC26\n231000 NGN")).toBe(false);
    expect(shownAsPaid("Payment Summary\nInvoice\n28DEC26")).toBe(false);
    expect(shownAsPaid("Payment Summary\npowered byVidecom")).toBe(false);
    expect(shownAsPaid("Payment Summary\nAmount outstanding 231000 NGN\nPay Now")).toBe(false);
    expect(shownAsPaid("Payment Summary\nInvoice 231000 NGN\nPay Now")).toBe(false);
    expect(shownAsPaid("Invoice 231000 NGN")).toBe(false);
  });
  it("after Next was pressed, a failure is never called 'not bought'", () => {
    expect(payFailure("x", { total: 1 })).toBe("PAY_NOT_DONE: x");
    expect(payFailure("x", { total: 1, submitted: true })).toBe("PAY_UNCLEAR: x");
    expect(payFailure("PAY_PRICE_CHANGED: y", { total: 1 })).toBe("PAY_PRICE_CHANGED: y");
  });
});
