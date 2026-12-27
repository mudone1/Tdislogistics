import { describe, it, expect } from "@jest/globals";
import { lookupShows } from "../VarsBookOnHold";

describe("lookupShows", () => {
  it("the login box is not the booking (the picture sent on 2026-12-27)", () => {
    expect(lookupShows("Login...\nPlease Wait\nOk", "AB12CD")).toBe("loading");
    expect(lookupShows("Login...\nPlease Wait\nAB12CD\nOk", "AB12CD")).toBe("loading");
    expect(lookupShows("", "AB12CD")).toBe("loading");
  });
  it("the booking's own page", () => {
    expect(lookupShows("My Booking\nBooking Reference: ab12cd\nNo Ticket", "AB12CD")).toBe("booking");
  });
  it("not found", () => {
    expect(lookupShows("Booking not found!", "AB12CD")).toBe("not_found");
    expect(lookupShows("No Itinerary AB12CD", "AB12CD")).toBe("not_found");
  });
});
