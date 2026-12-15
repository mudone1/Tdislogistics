import { describe, it, expect } from "vitest";
import { GroupSendPacer } from "./groupPacer";

// A fake clock: sleep() moves time forward instantly.
function setup(random = () => 0) {
  let t = 0;
  const sentAt: number[] = [];
  const pacer = new GroupSendPacer({
    pauseMinMs: 2000,
    pauseMaxMs: 6000,
    gapMinMs: 5000,
    gapMaxMs: 10000,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    random,
    onTurn: (at) => sentAt.push(at),
  });
  const send = () => pacer.wait();
  return { pacer, sentAt, send, advance: (ms: number) => (t += ms) };
}

describe("group replies go out one at a time", () => {
  it("five groups at once: 2s for the first, then 5s apart", async () => {
    const { sentAt, send } = setup(() => 0);
    await Promise.all([send(), send(), send(), send(), send()]);
    expect(sentAt).toEqual([2000, 7000, 12000, 17000, 22000]);
  });

  it("the gap goes up to 10s", async () => {
    const { sentAt, send } = setup(() => 0.999999);
    await Promise.all([send(), send(), send()]);
    expect(sentAt.map((t) => Math.round(t))).toEqual([6000, 16000, 26000]);
  });

  it("after a quiet spell, only the short pause", async () => {
    const { sentAt, send, advance } = setup(() => 0);
    await send();
    advance(60_000);
    await send();
    expect(sentAt).toEqual([2000, 64000]);
  });

  it("a reply soon after the last still keeps the 5s gap", async () => {
    const { sentAt, send, advance } = setup(() => 0);
    await send();
    advance(1000);
    await send();
    expect(sentAt).toEqual([2000, 7000]);
  });
});
