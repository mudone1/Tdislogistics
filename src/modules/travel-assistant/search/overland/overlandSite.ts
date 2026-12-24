// Overland Airways site facts, kept apart from OverlandSearch.ts so the web
// app can build links without importing Playwright.

// The airports Overland's own booking widget offers (checked 2026-12-04).
export const OVERLAND_AIRPORTS = new Set(["ABV", "AKR", "GMO", "IBA", "ILR", "JAL", "LOS", "MXJ", "QRW"]);

// Overland's own results page, route and date filled in, e.g.
// https://www.overlandairways.com/flight-results/LOS-ABV/2026-12-10/NA/1/0/0
// Overland's site knows these three by codes of its own (the usual ones find nothing).
const SITE_CODES: Record<string, string> = { GMO: "GMO299", JAL: "DNJA0", MXJ: "MXJ299" };
export const siteCode = (iata: string): string => SITE_CODES[iata] ?? iata;

export function overlandResultsUrl(origin: string, destination: string, dateISO: string): string {
  return `https://www.overlandairways.com/flight-results/${siteCode(origin)}-${siteCode(destination)}/${dateISO}/NA/1/0/0`;
}
