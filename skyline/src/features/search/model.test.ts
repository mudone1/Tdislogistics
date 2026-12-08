import { describe, expect, it } from "vitest";
import { emptyRequest, requestFromQuery, requestToQuery, validateRequest, type SearchRequest } from "./model";

const TODAY = new Date(2026, 11, 8);
const ok: SearchRequest = {
  tripType: "ONE_WAY", origin: "ABV", destination: "LOS", departDate: "2026-12-09", returnDate: null,
  passengers: { adults: 1, children: 0, infants: 0 },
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
