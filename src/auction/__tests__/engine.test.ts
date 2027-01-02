import { describe, expect, it } from "@jest/globals";
import { YOU, clockEvents, clockText, minBid, placeBid, type Lot } from "@/modules/auction/engine";
import { rivalBid, seedLots } from "../demo";

const NOW = 1_800_000_000_000;
const lot = (over: Partial<Lot> = {}): Lot => ({ ...seedLots(NOW)[0], bids: [], watching: true, endsAt: NOW + 600_000, ...over });
const won = (l: Lot, amount = minBid(l), who = YOU) => {
  const r = placeBid(l, who, amount, NOW);
  if (!r.ok) throw new Error(r.reason);
  return r.lot;
};

describe("placing a bid", () => {
  it("opens at the starting price, then needs a full step", () => {
    const l = won(lot());
    expect(l.bids[0].amount).toBe(l.start);
    expect(placeBid(l, "Ade", l.start + l.step - 1, NOW).ok).toBe(false);
    expect(placeBid(l, "Ade", l.start + l.step, NOW).ok).toBe(true);
  });
  it("refuses the current leader, a closed lot and an unopened lot", () => {
    const l = won(lot());
    expect(placeBid(l, YOU, 9e9, NOW).ok).toBe(false);
    expect(placeBid(l, "Ade", 9e9, l.endsAt).ok).toBe(false);
    expect(placeBid(lot({ opensAt: NOW + 1 }), YOU, 9e9, NOW).ok).toBe(false);
  });
  it("refuses an amount that is not a number", () => expect(placeBid(lot(), YOU, NaN, NOW).ok).toBe(false));
});

describe("alerts", () => {
  const at = (s: number) => NOW + 600_000 - s * 1000;
  it("fires each mark once, as it is crossed", () => {
    expect(clockEvents(lot(), at(60.2), at(59.9))).toMatchObject([{ type: "closing", mark: 60 }]);
    expect(clockEvents(lot(), at(59.9), at(59.7))).toEqual([]);
  });
  it("after a long sleep reports only the latest mark, with the true time left", () =>
    expect(clockEvents(lot(), at(400), at(42))).toMatchObject([{ mark: 60, left: 42 }]));
  it("stays quiet for lots nobody here follows", () => expect(clockEvents(lot({ watching: false }), at(61), at(59))).toEqual([]));
  it("gives the key to the last highest bidder, once", () => {
    expect(clockEvents(won(lot()), at(1), at(0))).toMatchObject([{ type: "won" }]);
    expect(clockEvents(won(won(lot()), undefined, "Ade"), at(1), at(0))).toMatchObject([{ type: "lost" }]);
    expect(clockEvents(won(lot()), at(0), at(-1))).toEqual([]);
  });
});

it("sample bidders stop at their limit", () => {
  const l = won(lot({ rivalCap: 95_000 }), 95_000);
  expect(rivalBid(l, NOW, () => 0)).toBe(l);
});

it("shows hours only when there are some", () => {
  expect(clockText(9_630_000)).toBe("2:40:30");
  expect(clockText(59_001)).toBe("01:00");
});
