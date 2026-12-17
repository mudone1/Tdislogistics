import { describe, it, expect } from "@jest/globals";
import { legCabins, mergeBookingRequest, type BookingRequest } from "../bookingRequest";

describe("a cabin for each way (TDIS, 2026-12-17)", () => {
  const rt = "2026-12-27";
  it("business out, economy back", () => {
    expect(legCabins("BUSINESS", "B ValueJet Abuja to Lagos 20 Dec business class, return Lagos to Abuja 27 Dec economy", rt)).toEqual({ cabin: "BUSINESS", returnCabin: "ECONOMY" });
  });
  it("economy out, business back (whatever the AI said)", () => {
    expect(legCabins("BUSINESS", "B abv los 20 dec economy return 27 dec business", rt)).toEqual({ cabin: "ECONOMY", returnCabin: "BUSINESS" });
  });
  it("one cabin written once is for the whole trip", () => {
    expect(legCabins("BUSINESS", "B ABV-LOS 20 Dec return 27 Dec business", rt)).toEqual({ cabin: "BUSINESS", returnCabin: null });
    expect(legCabins("BUSINESS", "B ABV-LOS business 20 Dec return 27 Dec", rt)).toEqual({ cabin: "BUSINESS", returnCabin: null });
  });
  it("same cabin both ways, or one way", () => {
    expect(legCabins("PREMIUM", "B ABV-LOS 20 Dec premium, return 27 Dec premium", rt)).toEqual({ cabin: "PREMIUM", returnCabin: null });
    expect(legCabins("BUSINESS", "B ABV-LOS 20 Dec business, back economy", null)).toEqual({ cabin: "BUSINESS", returnCabin: null });
  });
  it("a reply naming the cabins replaces them; one that doesn't keeps them", () => {
    const base = { airline: "VALUEJET", airlineText: null, origin: "ABV", destination: "LOS", date: "2026-12-20", time: null, returnDate: rt, returnTime: null, cabin: "BUSINESS", returnCabin: "ECONOMY", passengers: [], phone: null, email: null } as BookingRequest;
    const none = { ...base, origin: null, destination: null, date: null, returnDate: null, cabin: "ECONOMY", returnCabin: null } as BookingRequest;
    expect(mergeBookingRequest(base, none, "7am").returnCabin).toBe("ECONOMY");
    expect(mergeBookingRequest(base, { ...none, cabin: "PREMIUM" }, "premium").returnCabin).toBe(null);
  });
});
