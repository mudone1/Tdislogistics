import { describe, expect, it } from "vitest";
import { emptyRequest, journeyLegs, journeyRoute, requestFromQuery, requestToQuery, validateRequest, withField, type SearchRequest } from "./model";

const TODAY = new Date(2026, 11, 8);
const ok: SearchRequest = {
  tripType: "ONE_WAY", origin: "ABV", destination: "LOS", departDate: "2026-12-09", returnDate: null,
  nextLegs: [], passengers: { adults: 1, children: 0, infants: 0 }, airlines: [],
};

describe("validateRequest", () => {
  it("accepts a complete one-way search", () => expect(validateRequest(ok, TODAY).ok).toBe(true));
  it("lists missing fields", () => {
    expect(validateRequest({ ...emptyRequest(TODAY), departDate: null }, TODAY).missing).toEqual(["origin", "destination", "departDate"]);
  });
  it("needs a return date for round trips", () => {
    expect(validateRequest({ ...ok, tripType: "ROUND_TRIP" }, TODAY).missing).toEqual(["returnDate"]);
  });
  it.each([
    [{ destination: "ABV" }, "same airport"],
    [{ departDate: "2026-12-07" }, "in the past"],
    [{ tripType: "ROUND_TRIP", returnDate: "2026-12-08" }, "on or after"],
    [{ passengers: { adults: 1, children: 0, infants: 2 } }, "infant"],
    [{ passengers: { adults: 5, children: 3, infants: 2 } }, "at most 9"],
    [{ passengers: { adults: 0, children: 1, infants: 0 } }, "At least one adult"],
    [{ origin: "XXX" }, "recognise"],
  ])("rejects %o", (patch, msg) => {
    const v = validateRequest({ ...ok, ...(patch as Partial<SearchRequest>) }, TODAY);
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toContain(msg);
  });
  it("allows today and a same-day return", () => {
    expect(validateRequest({ ...ok, departDate: "2026-12-08", tripType: "ROUND_TRIP", returnDate: "2026-12-08" }, TODAY).ok).toBe(true);
  });
});

describe("URL round trip", () => {
  it("one-way", () => {
    const q = requestToQuery(ok);
    expect(q).toBe("from=ABV&to=LOS&d=2026-12-09&a=1");
    expect(requestFromQuery(new URLSearchParams(q), TODAY)).toEqual(ok);
  });
  it("round trip with children and infants", () => {
    const rt: SearchRequest = { ...ok, tripType: "ROUND_TRIP", returnDate: "2026-12-12", passengers: { adults: 2, children: 1, infants: 1 } };
    expect(requestFromQuery(new URLSearchParams(requestToQuery(rt)), TODAY)).toEqual(rt);
  });
  it("rejects an invalid URL", () => {
    expect(requestFromQuery(new URLSearchParams("from=ABV&to=ABV&d=2026-12-09"), TODAY)).toBeNull();
    expect(requestFromQuery(new URLSearchParams("from=ABV"), TODAY)).toBeNull();
  });
});

describe("journeys", () => {
  const multi: SearchRequest = {
    ...ok, tripType: "MULTI_CITY", destination: "LOS", departDate: "2026-12-15",
    nextLegs: [{ destination: "JOS", date: "2027-01-02" }],
  };
  it("a round trip is two legs, the second reversed", () => {
    expect(journeyLegs({ ...ok, tripType: "ROUND_TRIP", returnDate: "2027-01-17" })).toEqual([
      { origin: "ABV", destination: "LOS", date: "2026-12-09", label: "Outbound" },
      { origin: "LOS", destination: "ABV", date: "2027-01-17", label: "Return" },
    ]);
  });
  it("a multi-city trip chains each flight from the previous destination", () => {
    expect(journeyLegs(multi)).toEqual([
      { origin: "ABV", destination: "LOS", date: "2026-12-15", label: "Flight 1" },
      { origin: "LOS", destination: "JOS", date: "2027-01-02", label: "Flight 2" },
    ]);
    expect(journeyRoute(multi)).toBe("ABV → LOS → JOS");
    expect(validateRequest(multi, TODAY).ok).toBe(true);
  });
  it("multi-city: lists each missing destination and date", () => {
    const v = validateRequest({ ...multi, nextLegs: [{ destination: "JOS", date: null }, { destination: null, date: "2027-01-05" }] }, TODAY);
    expect(v.missing).toEqual(["nextDate0", "nextDest1"]);
  });
  it.each([
    [[{ destination: "LOS", date: "2027-01-02" }], "same airport"],
    [[{ destination: "JOS", date: "2026-12-10" }], "before the flight before it"],
    [[], "at least one more flight"],
    [[1, 2, 3, 4].map(() => ({ destination: "JOS", date: "2027-01-02" })), "at most 4"],
  ])("multi-city rejects %o", (nextLegs, msg) => {
    expect(validateRequest({ ...multi, nextLegs }, TODAY).errors.join(" ")).toContain(msg);
  });
  it("withField sets a multi-city leg's fields", () => {
    expect(withField(multi, "nextDest1", "KAN").nextLegs).toEqual([{ destination: "JOS", date: "2027-01-02" }, { destination: "KAN", date: null }]);
  });
  it("multi-city and chosen airlines survive the URL", () => {
    const req = { ...multi, airlines: ["AIRPEACE", "UNITED"] };
    const q = requestToQuery(req);
    expect(q).toContain("n=JOS%3A2027-01-02");
    expect(q).toContain("al=AIRPEACE%2CUNITED");
    expect(requestFromQuery(new URLSearchParams(q), TODAY)).toEqual(req);
  });
  it("rejects an unknown airline", () => {
    expect(validateRequest({ ...ok, airlines: ["NOPE"] }, TODAY).ok).toBe(false);
  });
});

describe("cabin choice", () => {
  it("survives the URL, and a link without one means every cabin", () => {
    const req = { ...emptyRequest(), origin: "LOS", destination: "ABV", departDate: "2026-12-15", cabin: "Business" as const };
    const q = requestToQuery(req);
    expect(q).toContain("cb=business");
    expect(requestFromQuery(new URLSearchParams(q), TODAY)?.cabin).toBe("Business");
    expect(requestFromQuery(new URLSearchParams("from=LOS&to=ABV&d=2026-12-15&a=1"), TODAY)?.cabin).toBeUndefined();
    expect(requestFromQuery(new URLSearchParams("from=LOS&to=ABV&d=2026-12-15&a=1&cb=premium"), TODAY)?.cabin).toBe("Premium Eco");
  });
});
