import { describe, expect, it } from "vitest";
import { CMP, planComparison, type LegNeed } from "./comparisonLayout";

const NOTE = 70;
const one = (rows: number, onRequest = false): LegNeed[] => [{ rows, onRequest }];
const rowsOnPages = (pages: ReturnType<typeof planComparison>) => pages.flatMap((p) => p.legs.map((l) => l.to - l.from));

describe("planComparison: the options image fits its flight list", () => {
  it("2 airlines: one short page, roomy rows, no tall empty band", () => {
    const [p, ...rest] = planComparison(one(2), NOTE);
    expect(rest).toHaveLength(0);
    expect(p!.rowH).toBeGreaterThanOrEqual(112);
    expect(p!.height).toBe(CMP.MIN_H);
    // Whatever is left over at MIN_H is less than one row.
    const used = CMP.HEADER_H + CMP.TOP_PAD + CMP.SECTION_HEAD + 2 * p!.rowH + CMP.SECTION_GAP + NOTE + CMP.NOTE_PAD + CMP.FOOTER_H;
    expect(p!.height - used).toBeLessThan(p!.rowH);
  });

  it("grows with the list: 5 airlines taller than 2, 10 taller than 5", () => {
    const h = (n: number) => planComparison(one(n), NOTE)[0]!.height;
    expect(h(5)).toBeGreaterThan(h(2));
    expect(h(10)).toBeGreaterThan(h(5));
  });

  it("10 airlines one way: one page, all 10 rows, readable row height", () => {
    const pages = planComparison(one(10), NOTE);
    expect(pages).toHaveLength(1);
    expect(rowsOnPages(pages)).toEqual([10]);
    expect(pages[0]!.rowH).toBeGreaterThanOrEqual(CMP.MIN_ROW);
    expect(pages[0]!.height).toBeLessThanOrEqual(CMP.MAX_H);
  });

  it("10 + 10 round trip: continues on a second page instead of shrinking rows", () => {
    const pages = planComparison([{ rows: 10, onRequest: true }, { rows: 10, onRequest: true }], NOTE);
    expect(pages.length).toBeGreaterThan(1);
    expect(rowsOnPages(pages).reduce((a, b) => a + b, 0)).toBe(20);
    for (const p of pages) {
      expect(p.rowH).toBeGreaterThanOrEqual(CMP.MIN_ROW);
      expect(p.height).toBeLessThanOrEqual(CMP.MAX_H);
    }
  });

  it("pages share the rows evenly (no near-empty last page)", () => {
    const pages = planComparison([{ rows: 10, onRequest: true }, { rows: 10, onRequest: true }], NOTE);
    const perPage = pages.map((p) => p.legs.reduce((s, l) => s + l.to - l.from, 0));
    expect(Math.max(...perPage) - Math.min(...perPage)).toBeLessThanOrEqual(2);
  });

  it("very long lists: every row lands on exactly one page, in order", () => {
    const pages = planComparison([{ rows: 25, onRequest: true }, { rows: 3, onRequest: false }], NOTE);
    const seen: string[] = [];
    for (const p of pages) for (const l of p.legs) for (let r = l.from; r < l.to; r++) seen.push(`${l.leg}:${r}`);
    expect(seen).toEqual([...Array.from({ length: 25 }, (_, r) => `0:${r}`), "1:0", "1:1", "1:2"]);
    // A continued leg says so, and only a leg's last part carries its on-request line.
    const parts = pages.flatMap((p) => p.legs).filter((l) => l.leg === 0);
    expect(parts.slice(1).every((l) => l.continued)).toBe(true);
    expect(parts.filter((l) => l.onRequest)).toHaveLength(1);
    expect(parts.at(-1)!.onRequest).toBe(true);
  });

  it("a leg with no fares still gets one row (for the 'no fares' message)", () => {
    const [p] = planComparison([{ rows: 0, onRequest: false }, { rows: 3, onRequest: false }], NOTE);
    expect(p!.legs[0]).toMatchObject({ from: 0, to: 1 });
  });
});
