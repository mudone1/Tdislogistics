import { describe, it, expect } from "@jest/globals";
import { timeLimitAt, timeLimitIsClose } from "../holdTimeLimit";

describe("ticket time limit very close", () => {
  const now = new Date("2026-12-21T09:42:33Z"); // 10:42 in Lagos
  it("United held until 21Dec26 10:53 (Lagos) is 11 minutes away: close", () => {
    expect(timeLimitAt("21Dec26 10:53")?.toISOString()).toBe("2026-12-21T09:53:00.000Z");
    expect(timeLimitIsClose("21Dec26 10:53", now)).toBe(true);
  });
  it("Enugu Air held until 21Dec26 23:01 is hours away: not close", () => {
    expect(timeLimitIsClose("21Dec26 23:01", now)).toBe(false);
  });
  it("ValueJet 8X hold (about 10 minutes, ISO time): close", () => {
    expect(timeLimitIsClose(new Date(now.getTime() + 10 * 60_000).toISOString(), now)).toBe(true);
  });
  it("no time limit, or one it can't read: not close", () => {
    expect(timeLimitIsClose(null, now)).toBe(false);
    expect(timeLimitIsClose("soon", now)).toBe(false);
  });
});
