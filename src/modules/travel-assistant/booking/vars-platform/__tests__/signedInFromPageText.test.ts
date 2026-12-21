import { describe, it, expect } from "@jest/globals";
import { signedInFromPageText } from "../VarsBookOnHold";

describe("signedInFromPageText", () => {
  it("the page that failed Enugu job cmxxrvxxj0004js08bf0qtmaw (2026-12-21) is signed in", () => {
    const page = [
      "Dashboard",
      "Paystack",
      "Booking",
      "Find Booking",
      "Account",
      "Reports",
      "About",
      "Logged in as: AKEEB ABDULGAFAR",
      "Refine Search",
    ].join("\n");
    expect(signedInFromPageText(page)).toBe(true);
  });
  it("the same page as the error message quoted it, joined with ·", () => {
    expect(
      signedInFromPageText("Dashboard · Paystack · Booking · Find Booking · Account · Reports · About · Logged in as: AKEEB ABDULGAFAR · Refine Search")
    ).toBe(true);
  });
  it("the agent menu alone counts as signed in", () => {
    expect(signedInFromPageText("Dashboard\nBooking\nFind Booking\nAccount\nReports")).toBe(true);
  });
  it("the sign-in page is not signed in", () => {
    expect(signedInFromPageText("Agent Login\nUsername\nPassword\nOK\nForgotten password?")).toBe(false);
    expect(signedInFromPageText("Agent Login\nInvalid username or password\nUsername\nPassword")).toBe(false);
    expect(signedInFromPageText("")).toBe(false);
  });
});
