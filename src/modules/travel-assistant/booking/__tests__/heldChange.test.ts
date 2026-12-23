import { describe, expect, it, jest } from "@jest/globals";
import { whileBorrowed, changeId, finishHeldChange, holdChange, loginKey, releaseLogin } from "../heldChange";

const ask = { origin: "LOS", destination: "QOW", date: "2026-12-25", time: "08:00", sameTime: false, leg: null } as never;
const id = changeId("AIRPEACE", "1m340a", ask);
const login = loginKey("AIRPEACE", "a1");
const done = async () => ({ kind: "done" as const, result: "ok" });

describe("a free change waiting for the Y", () => {
  it("is finished once, then closed", async () => {
    const close = jest.fn(async () => {});
    await holdChange(id, login, done, close);
    expect(await finishHeldChange(changeId("AIRPEACE", "1M340A", ask))).toEqual({ kind: "done", result: "ok" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(await finishHeldChange(id)).toBeNull();
  });
  it("another request on the same ticket doesn't use it", async () => {
    await holdChange(id, login, done, async () => {});
    expect(await finishHeldChange(changeId("AIRPEACE", "1M340A", { ...(ask as object), date: "2026-12-26" } as never))).toBeNull();
    await releaseLogin(login);
  });
  it("is closed when its login is used, not when another's is", async () => {
    const close = jest.fn(async () => {});
    await holdChange(id, login, done, close);
    await releaseLogin(loginKey("AIRPEACE", "B2"));
    await releaseLogin(loginKey("ARIK", "A1"));
    expect(close).not.toHaveBeenCalled();
    await releaseLogin(loginKey("AIRPEACE", " A1 "));
    expect(close).toHaveBeenCalledTimes(1);
    expect(await finishHeldChange(id)).toBeNull();
  });
  it("an unknown login lets go of every page of that airline", async () => {
    await holdChange(id, login, done, async () => {});
    await releaseLogin(loginKey("AIRPEACE", ""));
    expect(await finishHeldChange(id)).toBeNull();
  });
  it("the login's next job waits for one being finished", async () => {
    const order: string[] = [];
    await holdChange(id, login, async () => { await new Promise((r) => setTimeout(r, 40)); order.push("reissued"); return done(); }, async () => {});
    const finishing = finishHeldChange(id);
    await releaseLogin(login);
    order.push("next job");
    await finishing;
    expect(order).toEqual(["reissued", "next job"]);
  });
  it("is let go after its time, and at most three wait", async () => {
    await holdChange(id, login, done, async () => {}, 20);
    await new Promise((r) => setTimeout(r, 50));
    expect(await finishHeldChange(id)).toBeNull();
    for (const n of ["1", "2", "3", "4"]) await holdChange(n, loginKey("ARIK", n), done, async () => {});
    expect(await finishHeldChange("1")).toBeNull();
    expect(await finishHeldChange("4")).not.toBeNull();
    await releaseLogin("ARIK:");
  });
  it("an error is final and the page is closed", async () => {
    const close = jest.fn(async () => {});
    await holdChange(id, login, async () => { throw new Error("didn't complete"); }, close);
    await expect(finishHeldChange(id)).rejects.toThrow("didn't complete");
    expect(close).toHaveBeenCalled();
    expect(await finishHeldChange(id)).toBeNull();
  });
});

describe("a login lent to a quote", () => {
  it("a booking on it closes the quote; the quote's own sign-in and other logins don't", async () => {
    const close = jest.fn(async () => {});
    const quote = { close, taken: false };
    await whileBorrowed(login, quote, async () => {
      await releaseLogin(login, quote);
      await releaseLogin(loginKey("AIRPEACE", "B2"));
      expect(quote.taken).toBe(false);
      await releaseLogin(login);
    });
    expect(quote.taken).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
