import { describe, expect, it } from "@jest/globals";
import { signInMessage } from "../craneSignIn";
import { craneBrowserChannel, isCraneAirline, portalUrl } from "../cranePortals";

describe("Crane sign-in", () => {
  it("quotes the sign-in page's own message", () => {
    expect(signInMessage("English\nUser Name:\nPassword:\nInvalid username or password\nLogin")).toBe("Invalid username or password");
    expect(signInMessage("English\nUser Name:\nPassword:\nLogin")).toBeNull();
  });
  it("portals and browser", () => {
    expect(portalUrl("ARIK", "/JSF/RezvEntry.xhtml")).toBe("https://arikair.crane.aero/JSF/RezvEntry.xhtml");
    expect(isCraneAirline("IBOM")).toBe(true);
    expect(isCraneAirline("ENUGU")).toBe(false);
    const before = process.env.CRANE_BROWSER_CHANNEL;
    delete process.env.CRANE_BROWSER_CHANNEL;
    delete process.env.AIRPEACE_BROWSER_CHANNEL;
    expect(craneBrowserChannel()).toBe("msedge");
    process.env.CRANE_BROWSER_CHANNEL = "chromium";
    expect(craneBrowserChannel()).toBeUndefined();
    if (before === undefined) delete process.env.CRANE_BROWSER_CHANNEL;
    else process.env.CRANE_BROWSER_CHANNEL = before;
  });
});

describe("the active-session pop-up (TDIS, 2026-12-22: always OK)", () => {
  it("is told apart from other pop-ups", async () => {
    const { isActiveSessionQuestion } = await import("../craneSignIn");
    expect(isActiveSessionQuestion("**An Active session exist for your user; system kill other session are you sure?")).toBe(true);
    expect(isActiveSessionQuestion("**Incorrect password, 2 attempts left")).toBe(false);
  });
});

describe("the windows watched after Login (Arik, slow site, 2026-12-23)", () => {
  const win = (name: string, closed = false) => ({ name, isClosed: () => closed });
  it("a window that opened late is watched, newest first, then the sign-in page", async () => {
    const { windowsToWatch } = await import("../craneSignIn");
    const signIn = win("sign-in");
    const early = win("early");
    const late = win("late");
    expect(windowsToWatch([signIn, early, late], signIn).map((p) => p.name)).toEqual(["late", "early", "sign-in"]);
  });
  it("closed windows are skipped, the sign-in page too", async () => {
    const { windowsToWatch } = await import("../craneSignIn");
    const signIn = win("sign-in", true);
    const portal = win("portal");
    expect(windowsToWatch([signIn, portal], signIn).map((p) => p.name)).toEqual(["portal"]);
  });
});
