import { afterEach, describe, expect, it, vi } from "vitest";
import { bookingDeskApi } from "./bookingDeskApi";

// The first live hold lost its time limit here (TDIS, 2026-12-26): the desk's
// own tests use a made-up api, so the website's real answer is read in this one.
describe("a finished booking, as the website sends it", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (result: object) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ jobId: "j", status: "SUCCESS", result }), { status: 200 })));
  const booked = { pnr: "1M411D", holdExpiresAt: "2026-12-26T07:09:00.000Z", totalPayable: 107100, currency: "NGN", hasScreenshot: true, screenshotUrl: "/s", screenshot2Url: "/s2" };

  it("everything the desk shows gets through, the time limit and the short-hold warning too", async () => {
    answer({ ...booked, shortHold: true, timeLimit: "Sat 26 Dec, 8:09 AM" });
    const { holdExpiresAt: _unused, ...shown } = booked;
    expect((await bookingDeskApi.job("j")).result).toEqual({ ...shown, shortHold: true, timeLimit: "Sat 26 Dec, 8:09 AM" });
  });

  it("no time limit: none shown, no warning", async () => {
    answer(booked);
    expect((await bookingDeskApi.job("j")).result).toMatchObject({ shortHold: false, timeLimit: null });
  });
});
