import { unsavedMessage } from "../AirPeaceBookOnHold";

describe("unsavedMessage", () => {
  it("gives the airline's reason when there is one", () => {
    expect(unsavedMessage("Air Peace", ["", "Email is not valid"])).toBe("Air Peace didn't save the booking: Email is not valid");
  });

  it("never says a booking wasn't saved when the airline just didn't answer", () => {
    const text = unsavedMessage("Aero Contractors", [""]);
    expect(text).toContain("may have been saved");
    expect(text).toContain("check the portal before booking again");
  });
});
