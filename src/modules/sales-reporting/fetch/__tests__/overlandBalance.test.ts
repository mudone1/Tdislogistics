import { describe, expect, it } from "@jest/globals";
import { parseAvailableDeposit } from "../overlandBalance";

describe("parseAvailableDeposit", () => {
  it("reads the amount under Your Personal Details", () => {
    expect(parseAvailableDeposit("Confirm password\nAvailable deposit:\nNGN 1,520,932.1\nApply changes")).toBe(1520932.1);
  });
  it("reads a whole amount", () => {
    expect(parseAvailableDeposit("Available deposit: NGN 980,000")).toBe(980000);
  });
  it("is null with no deposit shown", () => {
    expect(parseAvailableDeposit("Welcome Back")).toBeNull();
  });
});
