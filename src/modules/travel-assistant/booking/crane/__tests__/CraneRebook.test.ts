import { describe, expect, it } from "@jest/globals";
import { readOptionDate, readRebookState, rebookFare } from "../CraneRebook";
import { RebookStopError, readRebookStop } from "../../rebookErrors";
import type { ClassRow } from "../craneFares";

const row = (cls: string, seats: number, price: number, baggageKg = 20): ClassRow => ({ cls, basis: `${cls}OWD`, seats, price, priceText: `${price}.00 NGN`, baggageKg });
const rows = [row("Y", 9, 240000), row("L", 2, 133429), row("K", 5, 153000), row("J", 4, 286310, 30)];

describe("rebook an expired hold (TDIS recording, 1CCHPL, 2026-12-26)", () => {
  it("takes the same class, the next one up when it is full, or a cheaper one that opened", () => {
    expect(rebookFare(rows, "ECONOMY", 1, "ARIK")?.cls).toBe("L");
    expect(rebookFare(rows, "ECONOMY", 3, "ARIK")?.cls).toBe("K"); // everyone on one class
    expect(rebookFare([row("Q", 1, 99000), ...rows], "ECONOMY", 1, "ARIK")?.cls).toBe("Q");
  });
  it("never crosses to business", () => {
    expect(rebookFare([row("L", 0, 133429), row("J", 4, 286310, 30)], "ECONOMY", 1, "ARIK")).toBeNull();
    expect(rebookFare(rows, "BUSINESS", 1, "ARIK")?.cls).toBe("J");
  });
  it("only goes on when the booking has lost its flight", () => {
    const page = "PNR : 1CCHPL Sts Canceled PNR 1Adult Telephone: (00) 234 803 3404103 No flights were found";
    expect(readRebookState(page, 0)).toBe("ready");
    expect(readRebookState(page.replace("(00) 234 803 3404103", "2348033404103"), 0)).toBe("ready");
    expect(readRebookState("Sts Option PNR 1Adult", 1)).toBe("on_hold");
    expect(readRebookState("Canceled PNR 7252409259208", 0)).toBe("issued");
    expect(readRebookState("Please Wait...", 0)).toBe("unknown");
  });
  it("reads the new time limit on the booking (Lagos time)", () => {
    expect(readOptionDate("Option Date 26/12/2026 10:13")).toBe("2026-12-26T09:13:00.000Z");
    expect(readOptionDate("Option Date")).toBeNull();
  });
  it("carries why it stopped in the message", () => {
    expect(readRebookStop(new RebookStopError("on_hold", "x", "2026-12-26T09:13:00.000Z").message)).toEqual({ why: "on_hold", until: "2026-12-26T09:13:00.000Z" });
    expect(readRebookStop(new RebookStopError("issued", "x").message)).toEqual({ why: "issued", until: null });
    expect(readRebookStop("anything else")).toBeNull();
  });
});
