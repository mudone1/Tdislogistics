import { seatsAtSinglePrice } from "../VarsBookOnHold";

// Fares seen on the airlines' own sites, 24 Dec 2026.
describe("the seats at the price one passenger gets", () => {
  const f = (amount: number, seats: number | null = null) => ({ amount, seats });

  it("one cheap seat left: that one first (Enugu 25 Dec 10:35)", () => {
    expect(seatsAtSinglePrice([f(190001, 1)], [f(220001, 8)], 2)).toBe(1);
    expect(seatsAtSinglePrice([f(150001, 3)], [f(170000, 8)], 4)).toBe(3);
  });

  it("everyone gets the price: one booking", () => {
    expect(seatsAtSinglePrice([f(170000, 2)], [f(170000, 2)], 2)).toBeNull();
    expect(seatsAtSinglePrice([f(120001)], [f(120001)], 3)).toBeNull();
    expect(seatsAtSinglePrice([f(120001, 1)], [f(140000, 4)], 1)).toBeNull();
  });

  it("a round trip goes by the way with the fewest cheap seats", () => {
    expect(seatsAtSinglePrice([f(100, 3), f(100, 1)], [f(120), f(130)], 4)).toBe(1);
    // The outbound costs everyone the same: its seats don't matter.
    expect(seatsAtSinglePrice([f(100, 1), f(100, 2)], [f(100), f(130)], 4)).toBe(2);
  });

  it("never everyone, and nothing to go on means one booking", () => {
    expect(seatsAtSinglePrice([f(130001, 2)], [f(140000, 2)], 2)).toBe(1);
    expect(seatsAtSinglePrice([f(130001)], [f(140000)], 3)).toBe(2);
    expect(seatsAtSinglePrice([f(0)], [f(140000)], 2)).toBeNull();
    expect(seatsAtSinglePrice([], [f(140000)], 2)).toBeNull();
  });
});
