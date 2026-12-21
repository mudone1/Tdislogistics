import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StaffSignInNeeded, classifyPortalPage, forgetSavedSession, loadSession, requireSignedIn, saveSession, type StorageState } from "../savedSession";

const cookie = (name: string) => ({ name, value: `secret-${name}`, domain: "book-airpeace.crane.aero", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" as const });
const state: StorageState = { cookies: [cookie("JSESSIONID"), cookie("cf_clearance"), cookie("__cf_bm"), cookie("_cfuvid")], origins: [] };

describe("Air Peace saved sign-in", () => {
  let dir: string;
  const before = process.env.CONNECTOR_ENCRYPTION_KEY;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "airpeace-"));
    process.env.CONNECTOR_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (before === undefined) delete process.env.CONNECTOR_ENCRYPTION_KEY;
    else process.env.CONNECTOR_ENCRYPTION_KEY = before;
  });

  it("is encrypted, and leaves out the security check's cookies", () => {
    const file = join(dir, "s", "airpeace.enc");
    saveSession(file, state);
    expect(readFileSync(file, "utf8")).not.toContain("JSESSIONID");
    expect(loadSession(file).state.cookies.map((c) => c.name)).toEqual(["JSESSIONID"]);
  });
  it("no saved sign-in, or a forgotten one: a person is asked", () => {
    const file = join(dir, "airpeace.enc");
    expect(() => loadSession(file)).toThrow(StaffSignInNeeded);
    saveSession(file, state);
    forgetSavedSession(file);
    expect(() => loadSession(file)).toThrow(StaffSignInNeeded);
  });
  it("tells the pages apart", () => {
    expect(classifyPortalPage({ title: "Login", text: "User Name: Password: Login", hasPassword: true })).toBe("sign-in");
    expect(classifyPortalPage({ title: "Just a moment...", text: "", hasPassword: false })).toBe("security-check");
    expect(classifyPortalPage({ title: "", text: "Verify you are human", hasPassword: false })).toBe("security-check");
    expect(classifyPortalPage({ title: "Crane", text: "Your session has expired", hasPassword: false })).toBe("sign-in");
    expect(classifyPortalPage({ title: "Crane", text: "Reservation Reports Logout", hasPassword: false })).toBe("signed-in");
    expect(classifyPortalPage({ title: "", text: "", hasPassword: false })).toBe("unknown");
  });
  it("anything but a signed-in page stops the robot", () => {
    expect(() => requireSignedIn("signed-in")).not.toThrow();
    for (const k of ["sign-in", "security-check", "unknown"] as const) expect(() => requireSignedIn(k)).toThrow(StaffSignInNeeded);
  });
});
