import { expect, it } from "@jest/globals";
import { TEST_CODE, isTestCode } from "../testCode";

it("the test code works however it is typed, and never catches a real code", () => {
  for (const typed of [TEST_CODE, "tdis-test", "TDISTEST", " Tdis Test "]) expect(isTestCode(typed)).toBe(true);
  for (const real of ["ABCDE-23456", "", "TDIS", "TDIS-TESTS"]) expect(isTestCode(real)).toBe(false);
});
