import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentSlips, SLIP_WAIT_MS, mentionsRefund } from "./paymentSlips";

describe("payment slips", () => {
  const thank = vi.fn(async (_chatId: string) => {});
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

  it("knows the word", () => {
    for (const t of ["REFUND", "refunded", "Re-fund", "for refunds"]) expect(mentionsRefund(t)).toBe(true);
    for (const t of ["paid", "fund", "prefunded"]) expect(mentionsRefund(t)).toBe(false);
  });
});
