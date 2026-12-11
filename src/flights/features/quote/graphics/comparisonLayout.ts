// Page plan for the flight-options image. No drawing here, only sizes, so
// it can be tested on its own.
//
// The image is 1080 px wide and as tall as its flight list needs: a short
// list gives a short image (no empty band under the last flight), a long
// list a taller one. Rows get the largest comfortable height that still
// fits one page of at most MAX_H; only when even readable compact rows
// don't fit does the list continue on another page (each page repeats the
// header, notes and footer).

export const CMP = {
  HEADER_H: 250,
  TOP_PAD: 20,
  /** Section title above each flight list. */
  SECTION_HEAD: 42,
  /** Space under each list box. */
  SECTION_GAP: 24,
  /** "+ N more" line inside the box (not used once pages exist, kept for one-row legs). */
  ONREQ_H: 30,
  NOTE_PAD: 16,
  FOOTER_H: 84,
  /** Shortest image: keeps the header from dominating a two-flight list. */
  MIN_H: 760,
  /** Tallest page: 1080 × 1920 (9:16), the tallest shape WhatsApp and Instagram show whole. */
  MAX_H: 1920,
  /** Row heights to try, roomiest first. */
  ROWS: [124, 112, 104, 96, 90],
  /** Rows are never shorter than this (readability floor). */
  MIN_ROW: 90,
} as const;

export interface LegNeed {
  /** Rows in this leg's list (one per airline). 0 shows a "no fares" row. */
  rows: number;
  /** Has an "Also flying this route (fare on request)" line. */
  onRequest: boolean;
}

export interface PageLeg {
  leg: number;
  /** Rows [from, to) of that leg's list. */
  from: number;
  to: number;
  /** The leg started on an earlier page. */
  continued: boolean;
  /** Draw the on-request line (only on a leg's last part). */
  onRequest: boolean;
}

export interface ComparisonPage {
  legs: PageLeg[];
  rowH: number;
  /** Image height in px (1×). */
  height: number;
}

const rowsOf = (n: LegNeed) => Math.max(n.rows, 1);

function sectionHeight(rows: number, rowH: number, onRequest: boolean): number {
  return CMP.SECTION_HEAD + rows * rowH + CMP.SECTION_GAP + (onRequest ? CMP.ONREQ_H : 0);
}

/** Height of a page holding these legs, before the MIN_H floor. */
function contentHeight(parts: { rows: number; onRequest: boolean }[], rowH: number, noteH: number): number {
  return CMP.HEADER_H + CMP.TOP_PAD + parts.reduce((s, p) => s + sectionHeight(p.rows, rowH, p.onRequest), 0) + noteH + CMP.NOTE_PAD + CMP.FOOTER_H;
}

/**
 * noteH: height of the notes block (fare notes + the bold fare-change note),
 * measured by the renderer from the wrapped text.
 */
export function planComparison(needs: LegNeed[], noteH: number): ComparisonPage[] {
  const whole = needs.map((n) => ({ rows: rowsOf(n), onRequest: n.onRequest }));
  // One page, if any row height fits.
  for (const rowH of CMP.ROWS) {
    const h = contentHeight(whole, rowH, noteH);
    if (h <= CMP.MAX_H) {
      // Short lists: grow rows (up to the roomiest) to reach MIN_H, then let the page stop there.
      let r: number = rowH;
      const total = whole.reduce((s, p) => s + p.rows, 0);
      if (h < CMP.MIN_H) r = Math.min(CMP.ROWS[0], rowH + Math.floor((CMP.MIN_H - h) / total));
      const height = Math.max(CMP.MIN_H, contentHeight(whole, r, noteH));
      return [{ legs: needs.map((n, i) => ({ leg: i, from: 0, to: rowsOf(n), continued: false, onRequest: n.onRequest })), rowH: r, height }];
    }
  }
  // Several pages at the readable floor. First find how many pages a
  // greedy fill needs, then refill with an even share of rows per page,
  // so the last page isn't a couple of flights and empty space.
  const greedy = paginate(needs, noteH, Infinity);
  const totalRows = whole.reduce((s, p) => s + p.rows, 0);
  const even = paginate(needs, noteH, Math.ceil(totalRows / greedy.length));
  return even.length === greedy.length ? even : greedy;
}

function paginate(needs: LegNeed[], noteH: number, maxRowsPerPage: number): ComparisonPage[] {
  const rowH = CMP.MIN_ROW;
  const room = CMP.MAX_H - (CMP.HEADER_H + CMP.TOP_PAD + noteH + CMP.NOTE_PAD + CMP.FOOTER_H);
  const pages: ComparisonPage[] = [];
  let rowsHere = 0;
  let cur: PageLeg[] = [], used = 0;
  const close = () => {
    if (!cur.length) return;
    const parts = cur.map((p) => ({ rows: p.to - p.from, onRequest: p.onRequest }));
    pages.push({ legs: cur, rowH, height: Math.max(CMP.MIN_H, contentHeight(parts, rowH, noteH)) });
    cur = []; used = 0; rowsHere = 0;
  };
  needs.forEach((n, leg) => {
    const total = rowsOf(n);
    let from = 0;
    while (from < total) {
      const left = total - from;
      const fitsRows = (extra: number) => Math.min(maxRowsPerPage - rowsHere, Math.floor((room - used - CMP.SECTION_HEAD - CMP.SECTION_GAP - extra) / rowH));
      // All the rest, with its on-request line?
      let take = Math.min(left, fitsRows(n.onRequest ? CMP.ONREQ_H : 0));
      if (take < left) take = Math.min(left - 1, fitsRows(0));
      // Too little room left for a useful part (fewer than 2 rows): start a new page.
      if (take < Math.min(2, left)) { if (cur.length) { close(); continue; } take = Math.max(1, take); }
      const last = from + take >= total;
      cur.push({ leg, from, to: from + take, continued: from > 0, onRequest: last && n.onRequest });
      used += sectionHeight(take, rowH, last && n.onRequest);
      rowsHere += take;
      from += take;
      if (!last) close();
    }
  });
  close();
  return pages;
}
