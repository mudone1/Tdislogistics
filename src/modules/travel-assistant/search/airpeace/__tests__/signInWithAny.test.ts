import { describe, expect, it, jest } from "@jest/globals";

// jest runs without the database or the browser.
jest.mock("../../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
jest.mock("web-push", () => ({ setVapidDetails() {}, sendNotification: async () => {} }), { virtual: true });

import { alertStillBlocks, signInWithAny } from "../AirPeaceAgentSearch";
import { LoginInUse, recentlyUnanswered, SignInUnanswered } from "../../../booking/crane/craneSignIn";
import { PasswordRefused, StaffSignInNeeded } from "../../../booking/airpeace/savedSession";
import { whileBusy } from "../../../booking/airpeace/busyLogins";

const login = (username: string) => ({ username, password: "x" });
const free = async () => [{ ...login("a1"), off: false }, { ...login("B2"), off: true }, { ...login("C3"), off: false }, { ...login("D4"), off: false }];
const silent = () => new SignInUnanswered("Air Peace", 25_000);

describe("a booking's search when a login doesn't work (Air Peace, TDIS, 2026-12-29)", () => {
  it("the usual login first, with no other tried when it works", async () => {
    const tried: string[] = [];
    const r = await signInWithAny("AIRPEACE", login("A1"), free, async (l) => (tried.push(l.username), "page"));
    expect(r).toEqual({ page: "page", username: "A1" });
    expect(tried).toEqual(["A1"]);
  });
  it("no answer, or a refused password: the next login; people at work aren't signed out", async () => {
    for (const problem of [silent(), new PasswordRefused("refused")]) {
      const tried: [string, boolean | undefined][] = [];
      const r = await signInWithAny("AIRPEACE", login("A1"), free, async (l, o) => {
        tried.push([l.username, o.leaveOthers]);
        if (l.username === "A1") throw problem;
        if (l.username === "B2") throw new LoginInUse("Air Peace");
        return "page";
      });
      expect(r.username).toBe("C3");
      expect(tried).toEqual([["A1", false], ["B2", false], ["C3", true]]);
    }
  });
  it("three at most, a busy one left alone, and the first problem's kind is told", async () => {
    const tried: string[] = [];
    await whileBusy("AIRPEACE", "B2", async () => {
      await expect(
        signInWithAny("AIRPEACE", login("A1"), free, async (l) => {
          tried.push(l.username);
          throw l.username === "A1" ? silent() : new LoginInUse("Air Peace");
        })
      ).rejects.toThrow(/didn't answer the sign-in/);
    });
    expect(tried).toEqual(["A1", "C3", "D4"]);
  });
  it("a security check stops it at once", async () => {
    let n = 0;
    await expect(signInWithAny("AIRPEACE", login("A1"), free, async () => { n++; throw new StaffSignInNeeded("security-check"); })).rejects.toThrow(/security check/);
    expect(n).toBe(1);
  });
  it("no answer closes the portal for 3 minutes, not 15", () => {
    const alert = { since: "2026-12-29T07:00:00Z", reason: silent().message, announced: false };
    const at = Date.parse(alert.since);
    expect(alertStillBlocks(alert, at + 2 * 60_000)).toBe(true);
    expect(alertStillBlocks(alert, at + 4 * 60_000)).toBe(false);
    expect(alertStillBlocks({ ...alert, reason: "Air Peace didn't accept the saved login." }, at + 4 * 60_000)).toBe(true);
    expect(recentlyUnanswered("AIRPEACE", "never")).toBe(false);
  });
});
