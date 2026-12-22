import { describe, expect, it } from "@jest/globals";
import { isPasswordRefusal } from "../craneSignIn";
import { PasswordRefused, StaffSignInNeeded } from "../../airpeace/savedSession";

describe("a refused password (TDIS, 2026-12-22)", () => {
  it("is read from the portal's words", () => {
    for (const w of ["Invalid username or password", "Password is incorrect", "User is locked", "Authentication failed"]) expect(isPasswordRefusal(w)).toBe(true);
    for (const w of ["Please wait", "Session timed out", "Service unavailable"]) expect(isPasswordRefusal(w)).toBe(false);
  });
  it("is a sign-in problem the search tells apart", () => {
    const err = new PasswordRefused("Air Peace refused this login's password");
    expect(err).toBeInstanceOf(StaffSignInNeeded);
    expect(err.name).toBe("PasswordRefused");
    expect(err.reason).toBe("sign-in");
  });
});
