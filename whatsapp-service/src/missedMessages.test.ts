import { describe, expect, it } from "vitest";
import { RECENT_MS, UnopenedMessages, closeReason, hasContent, shouldRead } from "./missedMessages";

describe("messages that used to go missing", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  const sec = (agoMs: number) => (now - agoMs) / 1000;

  it("reads new messages, and recent ones labelled old", () => {
    expect(shouldRead("notify", "1@g.us", 0, now)).toBe(true);
    expect(shouldRead("append", "1@g.us", sec(1_000), now)).toBe(true);
    expect(shouldRead("append", "1@g.us", sec(RECENT_MS - 1_000), now)).toBe(true);
  });

  it("never channels or statuses labelled old", () => {
    expect(shouldRead("append", "1@newsletter", sec(1_000), now)).toBe(false);
    expect(shouldRead("append", "status@broadcast", sec(1_000), now)).toBe(false);
    expect(shouldRead("append", "1@lid", sec(1_000), now)).toBe(true);
  });

  it("leaves old ones alone, and ones without a time", () => {
    expect(shouldRead("append", "1@g.us", sec(RECENT_MS), now)).toBe(false);
    expect(shouldRead("append", "1@g.us", 0, now)).toBe(false);
    expect(shouldRead("append", "1@g.us", NaN, now)).toBe(false);
  });

  it("a sender's key alone is not a message", () => {
    expect(hasContent({ senderKeyDistributionMessage: {}, messageContextInfo: {} })).toBe(false);
    expect(hasContent({ senderKeyDistributionMessage: {}, imageMessage: {} })).toBe(true);
  });

  it("follows an unopened message until it arrives again", () => {
    const u = new UnopenedMessages();
    expect(u.failed("a", sec(2_000), now)).toBe(true);
    expect(u.failed("a", sec(0), now + 1_000)).toBe(false);
    expect(u.opened("b", now)).toBeNull();
    expect(u.opened("a", now + 4_000)).toEqual({ seconds: 4, tooLate: false });
    expect(u.opened("a", now)).toBeNull();
  });

  it("one first sent hours ago is too late to answer, however fast it arrives again", () => {
    const u = new UnopenedMessages();
    u.failed("old", sec(4 * 3_600_000), now);
    expect(u.opened("old", now + 10_000)).toEqual({ seconds: 10, tooLate: true });
  });

  it("says why the connection closed", () => {
    expect(closeReason(undefined)).toBe("unknown");
    expect(
      closeReason(Object.assign(new Error("Stream Errored (ack)"), { data: { tag: "stream:error", attrs: {}, content: [{ tag: "ack", attrs: { class: "message" } }] } }))
    ).toBe('Stream Errored (ack) {} ack {"class":"message"}');
  });
});
