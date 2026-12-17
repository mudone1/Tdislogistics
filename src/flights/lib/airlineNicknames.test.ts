import { describe, expect, it } from "vitest";
import { airlinesNamedIn, misspeltAirline } from "./airlines";

describe("airline nicknames and misspellings (TDIS, 2026-12-17)", () => {
  it("VK and UN", () => {
    expect(airlinesNamedIn("abv los 20 dec vk")).toEqual(["VALUEJET"]);
    expect(airlinesNamedIn("UN abv-los tomorrow")).toEqual(["UNITED"]);
  });
  it("misspellings", () => {
    expect(airlinesNamedIn("valujet abv los")).toEqual(["VALUEJET"]);
    expect(airlinesNamedIn("vaue jet abv los")).toEqual(["VALUEJET"]);
    expect(airlinesNamedIn("unitd abv los")).toEqual(["UNITED"]);
    expect(airlinesNamedIn("airpeac abv los")).toEqual(["AIRPEACE"]);
  });
  it("cities and ordinary words are not airlines", () => {
    expect(airlinesNamedIn("abuja to lagos tomorrow")).toEqual([]);
    expect(airlinesNamedIn("kano to lagos")).toEqual([]);
    expect(misspeltAirline("unite")).toBeNull();
    expect(misspeltAirline("lagos")).toBeNull();
  });
});
