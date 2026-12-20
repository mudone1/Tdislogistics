import { describe, it, expect } from "@jest/globals";
import { chooseCabin } from "../VarsBookOnHold";

const ok = { kind: "ok" };
const none = { kind: "cabin" };

describe("business or premium on United / Enugu Air", () => {
  it("takes premium economy when the flight has it", () => {
    expect(chooseCabin("BUSINESS", true, [ok], [ok])).toBe("PREMIUM");
    expect(chooseCabin("PREMIUM", true, [ok, ok], [])).toBe("PREMIUM");
  });
  it("takes business when there is no premium", () => {
    expect(chooseCabin("BUSINESS", true, [none], [ok])).toBe("BUSINESS");
    expect(chooseCabin("PREMIUM", true, [ok, none], [ok, ok])).toBe("BUSINESS");
  });
  it("takes the cheaper when the flight has both (TDIS, 2026-12-20)", () => {
    expect(chooseCabin("BUSINESS", true, [ok], [ok], { premium: 140000, business: 210000 })).toBe("PREMIUM");
    expect(chooseCabin("PREMIUM", true, [ok], [ok], { premium: 210000, business: 180000 })).toBe("BUSINESS");
    expect(chooseCabin("PREMIUM", true, [ok], [none], { premium: 210000, business: 0 })).toBe("PREMIUM");
    expect(chooseCabin("BUSINESS", true, [none], [none], { premium: 0, business: 0 })).toBe("PREMIUM");
  });
  it("other airlines and economy are unchanged", () => {
    expect(chooseCabin("BUSINESS", false, [ok], [ok])).toBe("BUSINESS");
    expect(chooseCabin("ECONOMY", true, [ok], [ok])).toBe("ECONOMY");
  });
});

import { inBand, fareCabin } from "../VarsBookOnHold";

describe("XeJet business and first class", () => {
  it("business asked looks at business fares first, first class separately", () => {
    expect(fareCabin("First Class")).toBe("BUSINESS");
    expect(inBand("Business Flex", "BUSINESS_ONLY")).toBe(true);
    expect(inBand("First Class", "BUSINESS_ONLY")).toBe(false);
    expect(inBand("First Class", "FIRST_ONLY")).toBe(true);
    expect(inBand("Business", "FIRST_ONLY")).toBe(false);
    expect(inBand("First Class", undefined)).toBe(true);
  });
});
