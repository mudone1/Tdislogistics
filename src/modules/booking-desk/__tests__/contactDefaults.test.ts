import { describe, it, expect, jest } from "@jest/globals";

jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: jest.fn() }));

import { fillContactDefaults, nigerianPhoneIn, type BookingRequest } from "../bookingRequest";

const base = (phone: string | null, email: string | null): BookingRequest => ({
  airline: "ENUGU", airlineText: null, origin: "ABV", destination: "LOS", date: "2099-01-01", time: null,
  returnDate: null, returnTime: null, cabin: "ECONOMY", passengers: [], phone, email,
});
const desc = "Partner: Sky Travels. Acct 0123456789 GTB.\nDefault phone: 0803 123 4567\nEmail: bookings@skytravels.ng.";

describe("group description contact defaults", () => {
  it("fills both when the request has neither", () => {
    expect(fillContactDefaults(base(null, null), desc)).toMatchObject({ phone: "08031234567", email: "bookings@skytravels.ng" });
  });
  it("a phone sent with the request wins; the email still comes from the description", () => {
    expect(fillContactDefaults(base("08099999999", null), desc)).toMatchObject({ phone: "08099999999", email: "bookings@skytravels.ng" });
  });
  it("an email sent with the request wins; the phone still comes from the description", () => {
    expect(fillContactDefaults(base(null, "a@b.com"), desc)).toMatchObject({ phone: "08031234567", email: "a@b.com" });
  });
  it("both sent: the description is ignored", () => {
    expect(fillContactDefaults(base("08099999999", "a@b.com"), desc)).toMatchObject({ phone: "08099999999", email: "a@b.com" });
  });
  it("no description (private chat) or none in it: still missing, so the customer is asked", () => {
    expect(fillContactDefaults(base(null, null), "")).toMatchObject({ phone: null, email: null });
    expect(fillContactDefaults(base(null, null), "Welcome to our group")).toMatchObject({ phone: null, email: null });
  });
  it("never takes a bank account number as the phone", () => {
    expect(nigerianPhoneIn("Account: 0123456789 Access")).toBeNull();
    expect(nigerianPhoneIn("Call +234 803 123 4567")).toBe("+234 803 123 4567");
  });
});
