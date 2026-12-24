import { expect, it, jest } from "@jest/globals";
import type { Browser } from "playwright";
import { oneBrowser } from "../sharedBrowser";

const fake = () => { const b = { open: true, isConnected: () => b.open }; return b; };

it("searches arriving together open one browser, and one more when it closes", async () => {
  const made: ReturnType<typeof fake>[] = [];
  const launch = jest.fn(async () => { const b = fake(); made.push(b); return b as unknown as Browser; });
  const get = oneBrowser(launch);
  const six = await Promise.all(Array.from({ length: 6 }, get));
  expect(new Set(six).size).toBe(1);
  made[0]!.open = false;
  const next = await Promise.all([get(), get(), get()]);
  expect(new Set(next).size).toBe(1);
  expect(launch).toHaveBeenCalledTimes(2);
});

it("a browser that failed to open is tried again", async () => {
  const launch = jest.fn<() => Promise<Browser>>().mockRejectedValueOnce(new Error("no")).mockResolvedValue(fake() as unknown as Browser);
  const get = oneBrowser(launch);
  await expect(get()).rejects.toThrow("no");
  await expect(get()).resolves.toBeDefined();
});
