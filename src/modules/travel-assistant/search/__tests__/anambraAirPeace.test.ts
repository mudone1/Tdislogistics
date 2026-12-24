import { airlinesToQuery } from "../quoteSearch";
import { directBookingUrl } from "../directBookingLinks";

// Air Peace flies Abuja-Anambra (seen on FlyBro 2026-12-24), under ANA.
describe("Air Peace on Anambra quotes", () => {
  it.each([["ABV", "ANA"], ["ANA", "ABV"]])("is searched for %s-%s", (from, to) => {
    expect(airlinesToQuery(null, from, to)).toEqual(expect.arrayContaining(["AIRPEACE", "UNITED"]));
  });

  it("opens Air Peace's own page with ANA", () => {
    expect(directBookingUrl("AIRPEACE", "ABV", "ANA", "2027-01-06")).toContain("arrPort=ANA");
  });
});
