import { describe, it, expect } from "@jest/globals";

process.env.BROWSER_SEARCH_SLOTS = "2";
process.env.BROWSER_SEARCH_WAIT_MS = "600";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withBrowserSlot, browserQueueStats, BrowserQueueFullError } = require("../browserSlots") as typeof import("../browserSlots");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("browser search queue", () => {
  it("runs at most BROWSER_SEARCH_SLOTS at once; the rest wait their turn", async () => {
    let running = 0;
    let peak = 0;
    const job = () =>
      withBrowserSlot("test", async () => {
        running++;
        peak = Math.max(peak, running);
        await sleep(100);
        running--;
        return "ok";
      });
    const results = await Promise.all([job(), job(), job(), job()]);
    expect(results).toEqual(["ok", "ok", "ok", "ok"]);
    expect(peak).toBe(2);
    expect(browserQueueStats()).toEqual({ running: 0, waiting: 0, maxSlots: 2 });
  });

  it("refuses with a busy error when no slot frees up in time", async () => {
    const long = () => withBrowserSlot("long", () => sleep(1500));
    const a = long();
    const b = long();
    await expect(withBrowserSlot("late", async () => "never")).rejects.toBeInstanceOf(BrowserQueueFullError);
    await Promise.all([a, b]);
  });

  it("a failing search frees its slot", async () => {
    await expect(withBrowserSlot("bad", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(browserQueueStats().running).toBe(0);
  });
});
