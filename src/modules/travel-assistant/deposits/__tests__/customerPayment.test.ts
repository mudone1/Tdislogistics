import { describe, expect, it } from "@jest/globals";
import { isCustomerPayment } from "../customerPayment";

const slip = {
  isPaymentReceipt: true,
  readable: true,
  amount: 382000,
  paymentDate: null,
  paymentTime: null,
  referenceNumber: null,
  narration: "Air Peace ticket",
  bankChannel: "GTBank",
  beneficiary: "TDIS Logistics Limited",
  sender: "Ade Bello",
  refund: false,
};

describe("isCustomerPayment", () => {
  it("a customer paying TDIS, whatever the narration says", () => {
    expect(isCustomerPayment(slip)).toBe(true);
    expect(isCustomerPayment({ ...slip, sender: null, beneficiary: null })).toBe(true);
  });
  it("not a refund, TDIS's own transfer, an airline top-up or an unreadable slip", () => {
    expect(isCustomerPayment({ ...slip, refund: true })).toBe(false);
    expect(isCustomerPayment({ ...slip, sender: "TDIS LOGISTICS LIMITED", beneficiary: "Ade Bello" })).toBe(false);
    expect(isCustomerPayment({ ...slip, beneficiary: "Unitednigeria/logistics Tdis" })).toBe(false);
    expect(isCustomerPayment({ ...slip, readable: false })).toBe(false);
  });
});
