import { describe, expect, it } from "@jest/globals";
import { changeEvents, newer } from "../live";
import { YOU, phaseOf, type Lot } from "@/modules/auction/engine";
import { seedLots } from "../demo";

const NOW = 1_800_000_000_000;
const lot = (leader: string, over: Partial<Lot> = {}): Lot => ({ ...seedLots(NOW)[0], bids: [{ who: leader, amount: 90_000, at: NOW }], bidCount: 1, joined: true, closed: false, ...over });

describe("live feed", () => {
  it("nobody has won until the server says the lot is closed", () => {
    const l = lot(YOU);
    expect(phaseOf(l, l.endsAt + 500)).toBe("live");
    expect(phaseOf({ ...l, closed: true }, l.endsAt + 2000)).toBe("ended");
  });
  it("reports outbid, won and lost from what changed", () => {
    expect(changeEvents(lot(YOU), lot("Ade K."))).toMatchObject([{ type: "outbid", by: "Ade K." }]);
    expect(changeEvents(lot(YOU), lot(YOU, { closed: true }))).toMatchObject([{ type: "won" }]);
    expect(changeEvents(lot(YOU), lot("Ade K.", { closed: true }))).toMatchObject([{ type: "lost" }]);
    expect(changeEvents(lot("Ade K.", { joined: false }), lot("Ade K.", { joined: false, closed: true }))).toEqual([]);
  });
  it("an older answer arriving late changes nothing", () => {
    const now = lot("Ade K.", { bidCount: 5 });
    expect(newer(now, lot(YOU, { bidCount: 4 }))).toBe(now);
    expect(newer(lot(YOU, { closed: true }), lot(YOU)).closed).toBe(true);
  });
});
