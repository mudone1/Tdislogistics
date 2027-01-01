import { describe, expect, it } from "@jest/globals";
import { asksNewPassword, isPasswordRefusal, PasswordExpired, refusalPage } from "../craneSignIn";
import { checkMessage, readSignInFailure } from "../../../../airline-connectors/services/loginCheck";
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

describe("a password that ran out (Aero, TDIS, 2027-01-01)", () => {
  it("is read from the page the portal opens", () => {
    expect(asksNewPassword("User Profile\nYou Need To Change Your Password\nUser Code :\nOld Password :\nNew Password :")).toBe(true);
    expect(asksNewPassword("English\nUser Name:\nPassword:\nLogin\nForget password")).toBe(false);
    expect(asksNewPassword("Shortcut Menu\nReports\nChange Password\nLogout")).toBe(false);
  });
  it("is said plainly, and isn't taken for a wrong password", () => {
    const err = new PasswordExpired("Aero Contractors");
    expect(err).toBeInstanceOf(StaffSignInNeeded);
    expect(err.message).toContain("Aero Contractors wants a new password");
    expect(err.message).not.toMatch(/didn't answer/);
    const check = readSignInFailure(err);
    expect(check.outcome).toBe("expired");
    expect(checkMessage("Aero Contractors", check)).toContain("change the password there");
  });
});

describe("a wrong password said on a page of its own (Aero, TDIS, 2027-01-01)", () => {
  it("is a refusal, in the page's words", () => {
    for (const gap of ["\n", " "]) {
      const words = refusalPage(["English", "Your username or password missing. Please try again.8 attempst left!", "Please contact with airline.", "Go back", "Error Code:Login Error", "Home"].join(gap));
      expect(words).toBe("Your username or password missing. Please try again.8 attempst left!");
      expect(isPasswordRefusal(words!)).toBe(true);
    }
  });
  it("another error, or the sign-in page, is not", () => {
    expect(refusalPage("English ERROR Go back If the error persists, close this window and start over. Error Code:NOK Home")).toBeNull();
    expect(refusalPage("English\nUser Name:\nPassword:\nLogin\nForget password")).toBeNull();
    expect(refusalPage("You Need To Change Your Password")).toBeNull();
  });
});
