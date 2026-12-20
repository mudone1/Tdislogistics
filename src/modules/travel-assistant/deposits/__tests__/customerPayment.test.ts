import { describe, expect, it } from "@jest/globals";
import { isCustomerPayment, receivingAccount } from "../customerPayment";

const slip = {
  isPaymentReceipt: true,
  readable: true,
  amount: 382000,
  paymentDate: null,
  paymentTime: null,
  referenceNumber: null,
  narration: "Air Peace ticket",
  bankChannel: "GTBank",
  beneficiary: "TDIS Logistics Limited" as string | null,
  beneficiaryBank: "First Bank Of Nigeria" as string | null,
  beneficiaryAccount: "0000008888" as string | null,
  sender: "Ade Bello",
  refund: false,
};

describe("isCustomerPayment", () => {
  it("a customer paying TDIS, whatever the narration says", () => {
    expect(isCustomerPayment(slip)).toBe(true);
    expect(isCustomerPayment({ ...slip, sender: null, beneficiary: null })).toBe(true);
    expect(isCustomerPayment({ ...slip, sender: null, beneficiaryBank: null, beneficiaryAccount: null })).toBe(true);
  });
  it("names the bank it was paid into", () => {
    const zenith = { ...slip, beneficiary: "MR ADEWALE THOMAS X", beneficiaryBank: "Zenith Bank Plc", beneficiaryAccount: "000 000 0017" };
    expect(receivingAccount(slip)).toEqual({ bank: "First Bank" });
    expect(receivingAccount(zenith)).toEqual({ bank: "Zenith Bank" });
    expect(receivingAccount({ ...zenith, beneficiary: "X ADEWALE THOMAS", beneficiaryAccount: null })).toEqual({ bank: "Zenith Bank" });
    expect(receivingAccount({ ...zenith, beneficiary: null, beneficiaryAccount: "000****0017" })).toEqual({ bank: "Zenith Bank" });
    expect(receivingAccount({ ...zenith, beneficiaryBank: null, beneficiaryAccount: null })).toEqual({ bank: null });
  });
  it("money into anyone else's account gets nothing, even at the same bank (TDIS, 2026-12-20)", () => {
    const other = { ...slip, beneficiary: "Musa Bello", beneficiaryAccount: "0000001234" };
    expect(isCustomerPayment({ ...other, beneficiaryBank: "Zenith Bank" })).toBe(false);
    expect(isCustomerPayment({ ...other, beneficiaryBank: "First Bank" })).toBe(false);
    expect(isCustomerPayment({ ...other, beneficiary: "Adewale Musa" })).toBe(false);
    expect(isCustomerPayment({ ...other, beneficiaryBank: "GTBank", beneficiaryAccount: "0000000017" })).toBe(false);
    expect(isCustomerPayment({ ...slip, beneficiary: null, beneficiaryBank: null, beneficiaryAccount: null })).toBe(false);
    expect(isCustomerPayment({ ...other, sender: "Mr Adewale Thomas X" })).toBe(false);
  });
  it("not a refund, TDIS's own transfer, an airline top-up or an unreadable slip", () => {
    expect(isCustomerPayment({ ...slip, refund: true })).toBe(false);
    expect(isCustomerPayment({ ...slip, sender: "TDIS LOGISTICS LIMITED", beneficiary: "Ade Bello" })).toBe(false);
    expect(isCustomerPayment({ ...slip, beneficiary: "Unitednigeria/logistics Tdis" })).toBe(false);
    expect(isCustomerPayment({ ...slip, readable: false })).toBe(false);
  });
});
