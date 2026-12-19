import { describe, it, expect } from "@jest/globals";
import { requestedCabins } from "../formatFlightResults";

describe("Q all: every cabin", () => {
  it("all anywhere in the request", () => {
    expect(requestedCabins("ABV LOS 20 Dec all")).toEqual(["Economy", "Premium Eco", "Business"]);
    expect(requestedCabins("Abuja to Lagos all ValueJet 10am")).toEqual(["Economy", "Premium Eco", "Business"]);
  });
  it("Q all replying to a request (the bot's wording)", () => {
    expect(requestedCabins("Quote this trip on every airline (route, date and time only; ignore any names and contacts):\nShow all cabins.\nAbv bcu\n22 dec,return 24")).toEqual([
      "Economy",
      "Premium Eco",
      "Business",
    ]);
  });
  it("not 'all airlines' / 'all of'", () => {
    expect(requestedCabins("ABV LOS 20 Dec all airlines")).toEqual(["Economy"]);
    expect(requestedCabins("ABV LOS for all of us")).toEqual(["Economy"]);
  });
});
