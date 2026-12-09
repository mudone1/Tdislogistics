import { describe, expect, it } from "vitest";
import { interpret, parseNaturalLanguage } from "./parseNaturalLanguage";
import { emptyRequest } from "../model";

const TODAY = new Date(2026, 11, 8); // Tuesday 8 December 2026
const p = (s: string) => parseNaturalLanguage(s, TODAY);

describe("parseNaturalLanguage: examples from the brief", () => {
  it("Abuja to Lagos tomorrow", () => {
    expect(p("Abuja to Lagos tomorrow")).toEqual({ origin: "ABV", destination: "LOS", departDate: "2026-12-09" });
  });
  it("Lagos to Abuja on the 15th of January, return on the 20th", () => {
    expect(p("I want to travel from Lagos to Abuja on the 15th of January and return on the 20th")).toEqual({
      tripType: "ROUND_TRIP", origin: "LOS", destination: "ABV", departDate: "2027-01-15", returnDate: "2027-01-20",
    });
  });
  it("Abuja to Port Harcourt next Friday", () => {
    expect(p("Find me a flight from Abuja to Port Harcourt next Friday")).toEqual({ origin: "ABV", destination: "PHC", departDate: "2026-12-11" });
  });
  it("One-way Kano to Lagos for two adults", () => {
    expect(p("One-way flight from Kano to Lagos for two adults")).toEqual({
      tripType: "ONE_WAY", origin: "KAN", destination: "LOS", passengers: { adults: 2, children: 0, infants: 0 },
    });
  });
});

describe("parseNaturalLanguage: routes", () => {
  it.each([
    ["ABV-LOS", "ABV", "LOS"],
    ["los/abv", "LOS", "ABV"],
    ["PH to Abuja", "PHC", "ABV"],
    ["port harcourt to enugu", "PHC", "ENU"],
    ["Benin City to Lagos", "BNI", "LOS"],
    ["flying out of Lagos, going to Owerri", "LOS", "QOW"],
    ["Lagos Accra", "LOS", "ACC"],
    ["from uyo to calabar", "QUO", "CBQ"],
    ["Ibadan to Abuja", "IBA", "ABV"],
  ])("%s", (text, o, d) => {
    const r = p(text);
    expect([r.origin, r.destination]).toEqual([o, d]);
  });
  it("only a destination", () => expect(p("to Owerri on Saturday")).toEqual({ destination: "QOW", departDate: "2026-12-12" }));
  it("only an origin", () => expect(p("Kano")).toEqual({ origin: "KAN" }));
  it("a place we don't serve is reported", () => expect(p("Lagos to Minna tomorrow").unknownPlace).toBe("minna"));
  it("nothing recognisable", () => expect(p("hello there")).toEqual({}));
});

describe("parseNaturalLanguage: dates", () => {
  it.each([
    ["Lagos to Abuja today", "2026-12-08"],
    ["Lagos to Abuja day after tomorrow", "2026-12-10"],
    ["Lagos to Abuja in 3 days", "2026-12-11"],
    ["Lagos to Abuja in a week", "2026-12-15"],
    ["Lagos to Abuja on Dec 20", "2026-12-20"],
    ["Lagos to Abuja on 20 December", "2026-12-20"],
    ["Lagos to Abuja on the 5th of December", "2027-12-05"],
    ["Lagos to Abuja 12/12", "2026-12-12"],
    ["Lagos to Abuja 3/1", "2027-01-03"],
    ["Lagos to Abuja on the 15th", "2026-12-15"],
    ["Lagos to Abuja on the 2nd", "2027-01-02"],
    ["Lagos to Abuja on Tuesday", "2026-12-15"],
    ["Lagos to Abuja this Sunday", "2026-12-13"],
    ["Lagos to Abuja January 3rd", "2027-01-03"],
  ])("%s → %s", (text, date) => expect(p(text).departDate).toBe(date));

  it("no date mentioned", () => expect(p("Lagos to Abuja").departDate).toBeUndefined());
  it("impossible date is ignored", () => expect(p("Lagos to Abuja on 31 Feb").departDate).toBeUndefined());
});

describe("parseNaturalLanguage: round trips", () => {
  it("back on a weekday after the outbound", () => {
    expect(p("Abuja to Lagos on Friday and back on Monday")).toMatchObject({
      tripType: "ROUND_TRIP", departDate: "2026-12-11", returnDate: "2026-12-14",
    });
  });
  it("round trip with dates and passengers", () => {
    expect(p("Lagos to Enugu on Dec 20 for 2 adults and 1 child, round trip back on the 27th")).toEqual({
      tripType: "ROUND_TRIP", origin: "LOS", destination: "ENU", departDate: "2026-12-20", returnDate: "2026-12-27",
      passengers: { adults: 2, children: 1, infants: 0 },
    });
  });
  it("return in N days counts from the outbound date", () => {
    expect(p("Kano to Lagos on 10 January returning in 5 days")).toMatchObject({ departDate: "2027-01-10", returnDate: "2027-01-15" });
  });
  it("round trip without a return date", () => {
    const r = p("round trip Lagos to Abuja tomorrow");
    expect(r.tripType).toBe("ROUND_TRIP");
    expect(r.returnDate).toBeUndefined();
  });
});

describe("parseNaturalLanguage: passengers", () => {
  it.each([
    ["for 3 people", { adults: 3, children: 0, infants: 0 }],
    ["2 adults and 2 kids", { adults: 2, children: 2, infants: 0 }],
    ["one adult with my baby", { adults: 1, children: 0, infants: 1 }],
    ["two adults, one child and one infant", { adults: 2, children: 1, infants: 1 }],
    ["me and my wife", { adults: 2, children: 0, infants: 0 }],
    ["4 passengers", { adults: 4, children: 0, infants: 0 }],
  ])("%s", (text, pax) => expect(p(`Lagos to Abuja tomorrow ${text}`).passengers).toEqual(pax));
  it("no passengers mentioned", () => expect(p("Lagos to Abuja tomorrow").passengers).toBeUndefined());
});

describe("interpret: applying a sentence to the form", () => {
  const base = { ...emptyRequest(TODAY), origin: "ABV" };

  it("complete sentence → nothing to ask", () => {
    const r = interpret("Lagos to Abuja tomorrow for two adults", base, TODAY);
    expect(r.ask).toEqual([]);
    expect(r.request).toMatchObject({ origin: "LOS", destination: "ABV", departDate: "2026-12-09", passengers: { adults: 2 } });
  });
  it("keeps form fields the sentence didn't mention", () => {
    const r = interpret("to Owerri tomorrow", base, TODAY);
    expect(r.request.origin).toBe("ABV");
    expect(r.request.destination).toBe("QOW");
    expect(r.ask).toEqual([]);
  });
  it("asks for the date when none was said", () => {
    expect(interpret("Lagos to Abuja", base, TODAY).ask).toEqual(["departDate"]);
  });
  it("asks for the destination first, then the date", () => {
    expect(interpret("from Kano", { ...base, origin: null }, TODAY).ask).toEqual(["destination", "departDate"]);
  });
  it("asks for the return date of a round trip", () => {
    expect(interpret("round trip Lagos to Abuja tomorrow", base, TODAY).ask).toEqual(["returnDate"]);
  });
  it("one-way clears a previous return date", () => {
    const rt = { ...base, tripType: "ROUND_TRIP" as const, returnDate: "2026-12-20" };
    expect(interpret("one way Lagos to Abuja tomorrow", rt, TODAY).request.returnDate).toBeNull();
  });
  it("same city twice asks for a different destination", () => {
    expect(interpret("Lagos to Lagos tomorrow", base, TODAY).ask).toContain("destination");
  });
});

describe("parseNaturalLanguage: journeys", () => {
  it("return flight with departing / returning dates", () => {
    expect(p("Book a return flight from Abuja to Lagos, departing 15 December and returning 17 January")).toMatchObject({
      tripType: "ROUND_TRIP", origin: "ABV", destination: "LOS", departDate: "2026-12-15", returnDate: "2027-01-17",
    });
  });
  it("Abuja Lagos Abuja is a round trip", () => {
    expect(p("Abuja Lagos Abuja, 15th December to 17th January")).toEqual({
      tripType: "ROUND_TRIP", origin: "ABV", destination: "LOS", departDate: "2026-12-15", returnDate: "2027-01-17",
    });
    expect(p("Abuja – Lagos – Abuja, departing 15 December and returning 17 January")).toMatchObject({ tripType: "ROUND_TRIP", returnDate: "2027-01-17" });
  });
  it("continue to a third city is multi-city", () => {
    expect(p("I want to travel from Abuja to Lagos on 15 December and continue to Jos on 2 January")).toEqual({
      tripType: "MULTI_CITY", origin: "ABV", destination: "LOS", departDate: "2026-12-15",
      nextLegs: [{ destination: "JOS", date: "2027-01-02" }],
    });
  });
  it("arrows, four cities, a missing date", () => {
    expect(p("Lagos → Abuja → Kano → Lagos on 20 Dec, 22 Dec")).toEqual({
      tripType: "MULTI_CITY", origin: "LOS", destination: "ABV", departDate: "2026-12-20",
      nextLegs: [{ destination: "KAN", date: "2026-12-22" }, { destination: "LOS" }],
    });
  });
  it("international round trip", () => {
    expect(p("Find flights from Lagos to London on 10 January and return on 25 January")).toMatchObject({
      tripType: "ROUND_TRIP", origin: "LOS", destination: "LON", departDate: "2027-01-10", returnDate: "2027-01-25",
    });
  });
  it("English words that are airport codes aren't places", () => {
    expect(p("can you add a flight from Lagos to Abuja tomorrow").origin).toBe("LOS");
    expect(p("can you add a flight from Lagos to Abuja tomorrow").tripType).toBeUndefined();
  });
});

describe("parseNaturalLanguage: airlines", () => {
  it("one airline", () => expect(p("Air Peace from Lagos to Abuja tomorrow")).toMatchObject({ airlines: ["AIRPEACE"], origin: "LOS", destination: "ABV" }));
  it("two airlines, in the order said", () => {
    expect(p("Lagos to Abuja tomorrow on United Nigeria or Air Peace").airlines).toEqual(["UNITED", "AIRPEACE"]);
  });
  it("Ibom Air is an airline, not Uyo", () => {
    expect(p("Ibom Air Lagos to Abuja tomorrow")).toMatchObject({ airlines: ["IBOM"], origin: "LOS", destination: "ABV" });
  });
  it("international airline names", () => {
    expect(p("Emirates Lagos to Dubai on 20 December").airlines).toEqual(["EMIRATES"]);
    expect(p("Lagos to London with KLM or Virgin Atlantic").airlines).toEqual(["KLM", "VIRGIN"]);
  });
  it("no airline named", () => expect(p("Lagos to Abuja tomorrow").airlines).toBeUndefined());
});

describe("interpret: journeys and airlines", () => {
  const base = { ...emptyRequest(TODAY), origin: "ABV" };
  it("multi-city fills the extra flights and asks for a missing date", () => {
    const r = interpret("Abuja to Lagos on 15 December, then Jos", base, TODAY);
    expect(r.request.tripType).toBe("MULTI_CITY");
    expect(r.request.nextLegs).toEqual([{ destination: "JOS", date: null }]);
    expect(r.ask).toEqual(["nextDate0"]);
  });
  it("a plain route after a multi-city search goes back to one-way", () => {
    const multi = { ...base, tripType: "MULTI_CITY" as const, destination: "LOS", nextLegs: [{ destination: "JOS", date: "2027-01-02" }] };
    const r = interpret("Lagos to Kano tomorrow", multi, TODAY);
    expect(r.request.tripType).toBe("ONE_WAY");
    expect(r.request.nextLegs).toEqual([]);
  });
  it("sets the chosen airlines", () => {
    expect(interpret("Air Peace Lagos to Abuja tomorrow", base, TODAY).request.airlines).toEqual(["AIRPEACE"]);
  });
});
