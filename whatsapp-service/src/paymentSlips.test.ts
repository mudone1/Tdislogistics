import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentSlips, RESUME_WAIT_MS, SLIP_WAIT_MS, TOO_LATE_MS, memorySlipStore, mentionsRefund } from "./paymentSlips";

describe("payment slips", () => {
  const thank = vi.fn(async (_chatId: string) => true);
  let slips: PaymentSlips;
  beforeEach(() => {
    vi.useFakeTimers();
    thank.mockClear();
    slips = new PaymentSlips(thank);
  });
  afterEach(() => vi.useRealTimers());

  it("thanks once, a minute after the slip", () => {
    slips.slip("g");
    slips.slip("g");
    vi.advanceTimersByTime(SLIP_WAIT_MS - 1);
    expect(thank).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(thank).toHaveBeenCalledTimes(1);
    expect(thank).toHaveBeenCalledWith("g");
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
      vi.advanceTimersByTime(45_000);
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
