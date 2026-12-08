import { expect, test, type Download, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/** yyyy-mm-dd, n days from today in local time (as the app computes it). */
export function isoInDays(n: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface Pax { a: number; c?: number; i?: number }

export function resultsUrl(from: string, to: string, d: string, pax: Pax, r?: string): string {
  const q = new URLSearchParams({ from, to, d });
  if (r) q.set("r", r);
  q.set("a", String(pax.a));
  if (pax.c) q.set("c", String(pax.c));
  if (pax.i) q.set("i", String(pax.i));
  return `/?${q}`;
}

/** Waits until every airline on the visible leg has answered. */
export async function waitForLeg(page: Page): Promise<void> {
  await expect(page.locator("#results .progress")).toContainText(/flights? with live fares/, { timeout: 30_000 });
}

export const naira = (s: string): number => Number(s.replace(/[^\d]/g, ""));

/** Per-adult fare of a result card, read from its accessible name. */
export async function cardFare(page: Page, index = 0): Promise<number> {
  const label = (await page.locator("button.fcard").nth(index).getAttribute("aria-label")) ?? "";
  const m = label.match(/₦([\d,]+) per adult/);
  if (!m) throw new Error(`No fare in card label: ${label}`);
  return naira(m[1]!);
}

/** The pricing rule (placeholder defaults: child 100%, infant 10%, no service charge). */
export function expectedTotal(fares: number[], pax: Pax): number {
  return fares.reduce((sum, f) => sum + pax.a * f + (pax.c ?? 0) * f + (pax.i ?? 0) * Math.round(f * 0.1), 0);
}

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(download: Download, path: string): Promise<{ width: number; height: number }> {
  return download.saveAs(path).then(() => {
    const b = readFileSync(path);
    expect(b.subarray(1, 4).toString("ascii")).toBe("PNG");
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  });
}

/** Elements wider than the viewport that are not inside a deliberate horizontal scroller. */
export function horizontalOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const scrolls = (e: Element) => {
      for (let p = e.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === "auto" || o === "scroll" || o === "hidden") return true;
      }
      return false;
    };
    const w = document.documentElement.clientWidth;
    const bad = [...document.body.querySelectorAll("*")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && !scrolls(e); })
      .map((e) => `${e.tagName.toLowerCase()}.${(e as HTMLElement).className}`.slice(0, 80));
    if (document.documentElement.scrollWidth > w) bad.unshift(`page scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
    return bad;
  });
}

/** The same server on the main TDIS host (localhost), not the Skyline subdomain. */
export function mainHost(): string {
  return test.info().project.use.baseURL!.replace("//skyline.", "//");
}
