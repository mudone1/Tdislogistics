import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GROUP_PAUSE_MS, ONE_THANKS_MS, PaymentSlips, RESUME_WAIT_MS, SLIP_WAIT_MS, TOO_LATE_MS, memorySlipStore, mentionsRefund } from "./paymentSlips";

describe("payment slips", () => {
  const thank = vi.fn(async (_chatId: string) => true);
  let slips: PaymentSlips;
  beforeEach(() => {
    vi.useFakeTimers();
    thank.mockClear();
    slips = new PaymentSlips(thank);
  });
  afterEach(() => vi.useRealTimers());

  it("thanks once, 12 seconds after the slip", () => {
    slips.slip("g");
    slips.slip("g");
    vi.advanceTimersByTime(SLIP_WAIT_MS - 1);
    expect(thank).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(thank).toHaveBeenCalledTimes(1);
    expect(thank).toHaveBeenCalledWith("g");
  });

  it("counts from when it was posted: reading it, and a group's send pause, are part of the 12 seconds", () => {
    slips.slip("a@g.us", undefined, Date.now() - 5000);
    vi.advanceTimersByTime(SLIP_WAIT_MS - 5000 - GROUP_PAUSE_MS - 1);
    expect(thank).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(thank).toHaveBeenCalledTimes(1);
    slips.slip("b@g.us", undefined, Date.now() - 20_000); // slow to read: straight away
    vi.advanceTimersByTime(0);
    expect(thank).toHaveBeenCalledTimes(2);
  });

  it("one that arrives late still waits, so a refund sent after it is seen", () => {
    slips.slip("g", undefined, Date.now() - 10 * 60_000);
    vi.advanceTimersByTime(SLIP_WAIT_MS - 1);
    slips.heard("g", "refund");
    vi.advanceTimersByTime(60_000);
    expect(thank).not.toHaveBeenCalled();
  });

  it("slips sent together but read one by one: one thank-you, every payment to confirm", async () => {
    const received = vi.fn();
    const s = new PaymentSlips(thank, memorySlipStore(), () => true, SLIP_WAIT_MS, received);
    const pay = (amount: number) => ({ amount }) as never;
    const posted = Date.now();
    s.slip("g", pay(1), posted);
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS + 1000);
    s.slip("g", pay(2), posted);
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS);
    expect(thank).toHaveBeenCalledTimes(1);
    expect(received.mock.calls.flatMap((c) => c[1])).toEqual([{ amount: 1 }, { amount: 2 }]);
    await vi.advanceTimersByTimeAsync(ONE_THANKS_MS);
    s.slip("g", pay(3)); // another payment later
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS);
    expect(thank).toHaveBeenCalledTimes(2);
  });

  it("stays silent when refund is written after it, or just before it", () => {
    slips.slip("g");
    slips.heard("g", "Refunded boss");
    slips.heard("h", "pls refund this ticket");
    slips.slip("h");
    vi.advanceTimersByTime(SLIP_WAIT_MS * 2);
    expect(thank).not.toHaveBeenCalled();
  });

  it("other messages and other chats don't stop it", () => {
    slips.slip("g");
    slips.heard("g", "paid boss");
    slips.heard("other", "refund");
    vi.advanceTimersByTime(SLIP_WAIT_MS);
    expect(thank).toHaveBeenCalledTimes(1);
  });

  it("an old refund doesn't silence a new payment", () => {
    slips.heard("g", "refund");
    vi.advanceTimersByTime(6 * 60_000);
    slips.slip("g");
    vi.advanceTimersByTime(SLIP_WAIT_MS);
    expect(thank).toHaveBeenCalledTimes(1);
  });

  describe("a restart during the wait", () => {
    const restart = (store: ReturnType<typeof memorySlipStore>, connected = () => true) => {
      vi.clearAllTimers(); // the old process is gone
      return new PaymentSlips(thank, store, connected);
    };

    it("the thank-you still goes out, once, and not again after another restart", async () => {
      const store = memorySlipStore();
      new PaymentSlips(thank, store).slip("g");
      vi.advanceTimersByTime(SLIP_WAIT_MS / 2);
      const after = restart(store);
      await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS);
      expect(thank).not.toHaveBeenCalled(); // not before it is connected
      after.resume();
      after.resume(); // a reconnect
      await vi.advanceTimersByTimeAsync(RESUME_WAIT_MS);
      expect(thank).toHaveBeenCalledTimes(1);
      restart(store).resume();
      await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS * 2);
      expect(thank).toHaveBeenCalledTimes(1);
    });

    it("refund written before or after the restart still silences it", async () => {
      const store = memorySlipStore();
      const before = new PaymentSlips(thank, store);
      before.slip("g");
      before.heard("h", "refund");
      const after = restart(store);
      after.resume();
      after.heard("g", "refund boss");
      after.slip("h");
      await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS * 2);
      expect(thank).not.toHaveBeenCalled();
    });

    it("dropped when the number was off too long", async () => {
      const store = memorySlipStore();
      new PaymentSlips(thank, store).slip("g");
      const after = restart(store);
      vi.advanceTimersByTime(TOO_LATE_MS + SLIP_WAIT_MS);
      after.resume();
      await vi.advanceTimersByTimeAsync(RESUME_WAIT_MS);
      expect(thank).not.toHaveBeenCalled();
      expect(store.load().pending).toEqual({});
    });
  });

  it("waits for the connection to come back", async () => {
    let up = false;
    const s = new PaymentSlips(thank, memorySlipStore(), () => up);
    s.slip("g");
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS);
    expect(thank).not.toHaveBeenCalled();
    up = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(thank).toHaveBeenCalledTimes(1);
  });

  it("knows the word", () => {
    for (const t of ["REFUND", "refunded", "Re-fund", "for refunds"]) expect(mentionsRefund(t)).toBe(true);
    for (const t of ["paid", "fund", "prefunded"]) expect(mentionsRefund(t)).toBe(false);
  });
});
