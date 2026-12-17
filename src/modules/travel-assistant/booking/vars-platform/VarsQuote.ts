import { chromium } from "playwright";
import { dateParts, establishSession, withCarriedSessionId, type BookOnHoldCredentials } from "./VarsBookOnHold";

// "Q USF ..." (TDIS, 2026-12-17): fares as the logged-in agent sees them on
// the United USF account, for staff only (the control room). Every flight
// of the day with each fare's price, or "sold out".

export interface QuoteFare {
  name: string;
  amount: number | null;
  soldOut: boolean;
  seats: number | null;
}

export interface QuoteFlight {
  time: string;
  arrival: string | null;
  flightNumber: string | null;
  fares: QuoteFare[];
}

export interface VarsQuote {
  origin: string;
  destination: string;
  date: string;
  flights: QuoteFlight[];
}

export async function quoteVarsWithLogin(
  portal: { logTag: string; loginUrl: string; requirementsUrl: string },
  credentials: BookOnHoldCredentials,
  q: { origin: string; destination: string; date: string }
): Promise<VarsQuote> {
  const logTag = `${portal.logTag}-quote`;
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  try {
    const { page } = await establishSession(browser, portal.loginUrl, portal.requirementsUrl, credentials, logTag);
    if (!/agentSearch|requirements/i.test(page.url())) {
      await page.goto(withCarriedSessionId(portal.requirementsUrl, page.url()), { waitUntil: "domcontentloaded" }).catch(() => {});
    }
    const has = async (sel: string, value: string) =>
      page.locator(sel).locator(`option[value="${value}"]`).waitFor({ state: "attached", timeout: 8000 }).then(() => true).catch(() => false);
    if (!(await has("#Origin", q.origin))) throw new Error(`USF doesn't fly from ${q.origin}`);
    await page.locator("#Origin").selectOption(q.origin);
    if (!(await has("#Destination", q.destination))) throw new Error(`USF doesn't fly ${q.origin} to ${q.destination}`);
    await page.locator("#Destination").selectOption(q.destination);
    await page.locator("#ReturnTrip2").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new Event("click", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }).catch(() => {});
    await page.evaluate((dep) => {
      const w = window as unknown as { $: (sel: string) => { datepicker: (op: string, d: Date) => void } };
      w.$("#departuredate").datepicker("setDate", new Date(dep.y, dep.m, dep.d));
    }, dateParts(q.date));
    const refine = page.locator("#refineSearchButton");
    if (await refine.count().catch(() => 0)) await refine.first().click();
    else await page.locator('button, a, input[type="submit"], input[type="button"]').filter({ hasText: /^continue$/i }).first().click();
    await page.waitForURL(/FlightCal\.aspx/i, { timeout: 20000 }).catch(() => {});

    const panels = page.locator(".tab-pane.active .flt-panel");
    const noFlight = page.getByText(/no flight available on selected date/i).first();
    await Promise.race([
      panels.first().waitFor({ state: "visible", timeout: 30000 }),
      noFlight.waitFor({ state: "visible", timeout: 30000 }),
    ]).catch(() => {});
    if (await noFlight.isVisible().catch(() => false)) return { ...q, flights: [] };
    if (!(await panels.count())) {
      const body = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 400);
      throw new Error(`The USF flights never showed. Page: ${body}`);
    }
    const flights = await panels.evaluateAll((els) =>
      els.map((el) => {
        const text = (sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() || null;
        const fares = Array.from(el.querySelectorAll<HTMLElement>('[class*="classband-panel"]')).map((card) => {
          const name = card.getAttribute("data-classband") ?? card.querySelector(".class-band-name")?.textContent?.trim() ?? "Fare";
          const raw = card.querySelector<HTMLElement>("[data-original-amount]")?.getAttribute("data-original-amount");
          const amount = raw ? Number(raw.replace(/[^\d.]/g, "")) : NaN;
          const soldOut = !!card.querySelector(".seats-none") || /sold out/i.test(card.textContent ?? "");
          const seats = card.querySelector(".seats-count")?.textContent?.match(/(\d+)/);
          return { name, amount: Number.isFinite(amount) && amount > 0 ? amount : null, soldOut, seats: seats ? Number(seats[1]) : null };
        });
        const number = (el.textContent ?? "").match(/\b(UN|U5)\s?-?\s?(\d{2,4})\b/i);
        return {
          time: text(".cal-Depart-time .time") ?? "",
          arrival: text(".cal-Arrive-time .time"),
          flightNumber: number ? `${number[1]!.toUpperCase()}${number[2]}` : null,
          fares,
        };
      })
    );
    console.log(`[${logTag}] ${q.origin}-${q.destination} ${q.date}: ${flights.length} flight(s)`);
    return { ...q, flights: flights.filter((f) => f.time) };
  } finally {
    await browser.close().catch(() => {});
  }
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;

/** The normal portal's flights, for comparison (the public United search). */
export interface NormalFlight {
  departureTime: string;
  fareClasses: { fare: number | null; soldOut: boolean }[];
  fare?: number | null;
}

const hhmm = (t: string) => {
  const m = t.match(/(\d{1,2})[:.](\d{2})/);
  return m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : t.trim();
};

/** The cheapest fare still on sale, or null when everything is sold out. */
function cheapest(fares: { amount: number | null; soldOut: boolean }[]): number | null {
  const open = fares.filter((f) => !f.soldOut && f.amount != null).map((f) => f.amount!);
  return open.length ? Math.min(...open) : null;
}

/** True when no USF flight that day has a fare on sale ("No promo on this route"). */
export function noPromo(quote: VarsQuote): boolean {
  return quote.flights.every((f) => cheapest(f.fares) == null);
}

/**
 * One line per USF flight (TDIS, 2026-12-17), no flight number:
 * "07:20 at sold out" or "07:20 USF ₦98,000 · normal portal ₦120,000".
 */
export function quoteLines(quote: VarsQuote, normal: NormalFlight[] | null = null): string[] {
  if (!quote.flights.length) return ["No USF flight that day."];
  return quote.flights.map((f) => {
    const time = hhmm(f.time);
    const usf = cheapest(f.fares);
    if (usf == null) return `${time} at sold out`;
    const n = normal?.find((x) => hhmm(x.departureTime) === time);
    const normalFare = n ? cheapest(n.fareClasses.length ? n.fareClasses.map((c) => ({ amount: c.fare, soldOut: c.soldOut })) : [{ amount: n.fare ?? null, soldOut: false }]) : null;
    const normalText = normal == null ? "not checked" : !n ? "not listed" : normalFare == null ? "sold out" : naira(normalFare);
    return `${time} USF ${naira(usf)} · normal portal ${normalText}`;
  });
}
