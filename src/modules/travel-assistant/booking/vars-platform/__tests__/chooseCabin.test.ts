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
  it("other airlines and economy are unchanged", () => {
    expect(chooseCabin("BUSINESS", false, [ok], [ok])).toBe("BUSINESS");
    expect(chooseCabin("ECONOMY", true, [ok], [ok])).toBe("ECONOMY");
  });
});
