// Overland Airways site facts, kept apart from OverlandSearch.ts so the web
// app can build links without importing Playwright.

// The airports Overland's own booking widget offers (checked 2026-12-04).
export const OVERLAND_AIRPORTS = new Set(["ABV", "AKR", "GMO", "IBA", "ILR", "JAL", "LOS", "MXJ", "QRW"]);

// Overland's own results page, route and date filled in, e.g.
// https://www.overlandairways.com/flight-results/LOS-ABV/2026-12-10/NA/1/0/0
export function overlandResultsUrl(origin: string, destination: string, dateISO: string): string {
  return `https://www.overlandairways.com/flight-results/${origin}-${destination}/${dateISO}/NA/1/0/0`;
}
