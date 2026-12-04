import { chromium, type Browser } from "playwright";
import type { FareClassOption, FlightOption, FlightSearchQuery, FlightSearchResult } from "../../core/types";

// Overland Airways runs on AeroCRS. Its public results page
//   https://www.overlandairways.com/flight-results/LOS-ABV/2026-12-10/NA/1/0/0
// loads the flights from /controllers/flightresults/flightList.php?action=flightsPull
// as JSON (checked live 2026-12-04). The search opens that page in a normal
// headless browser and reads that JSON response — no form filling.
// The site sits behind Imperva/Incapsula. If it ever refuses the automated
// browser, the search reports an error instead of trying to get around it.

const AIRLINE_LABEL = "Overland Airways";
const SITE = "https://www.overlandairways.com";

// The airports Overland's own booking widget offers (checked 2026-12-04).
export const OVERLAND_AIRPORTS = new Set(["ABV", "AKR", "GMO", "IBA", "ILR", "JAL", "LOS", "MXJ", "QRW"]);

const PAGE_TIMEOUT_MS = 20_000;
// Flight times come back in UTC; Nigeria is UTC+1 all year (no DST).
const LAGOS_UTC_OFFSET_HOURS = 1;

export function overlandResultsUrl(origin: string, destination: string, dateISO: string): string {
  return `${SITE}/flight-results/${origin}-${destination}/${dateISO}/NA/1/0/0`;
}

let sharedBrowser: Browser | null = null;
async function getBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) return sharedBrowser;
  sharedBrowser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  sharedBrowser.on("disconnected", () => {
    sharedBrowser = null;
  });
  return sharedBrowser;
}

interface OverlandClass {
  classname?: string;
  cabinclass?: string;
  price?: string;
  freeseats?: number;
  bookable?: boolean;
  baggageallowance?: number;
  baggageunit?: string;
}

interface OverlandFlight {
  fltnum?: string;
  fromcode?: string;
  tocode?: string;
  via?: string;
  stdinutc?: string;
  stainutc?: string;
  classes?: OverlandClass[];
}

// "2026/12/10 06:15:00.000" (UTC) -> { date: "2026-12-10", time: "07:15" } in Lagos time.
function toLagosTime(utc: string | undefined): { date: string; time: string } | null {
  const m = utc?.match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + LAGOS_UTC_OFFSET_HOURS, +m[5]));
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function toOption(f: OverlandFlight, query: FlightSearchQuery): FlightOption | null {
  const dep = toLagosTime(f.stdinutc);
  if (!dep) return null;
  const arr = toLagosTime(f.stainutc);

  const fareClasses: FareClassOption[] = (f.classes ?? []).map((c) => {
    const fare = c.price != null ? Math.round(parseFloat(c.price)) : null;
    const seats = typeof c.freeseats === "number" ? c.freeseats : null;
    return {
      name: c.cabinclass && /premium/i.test(c.cabinclass) ? `Premium ${c.classname ?? ""}`.trim() : c.classname ?? "Economy",
      fare: fare != null && Number.isFinite(fare) ? fare : null,
      currency: "NGN",
      soldOut: c.bookable === false || seats === 0,
      seatsLeft: seats,
      refundPolicy: null,
      baggage: c.baggageallowance != null ? `${c.baggageallowance}${c.baggageunit ?? "kg"}` : null,
    };
  });
  const fares = fareClasses.filter((c) => !c.soldOut && c.fare != null).map((c) => c.fare as number);

  const startMs = Date.parse((f.stdinutc ?? "").replace(/\//g, "-").replace(" ", "T") + "Z");
  const endMs = Date.parse((f.stainutc ?? "").replace(/\//g, "-").replace(" ", "T") + "Z");
  const durationMinutes = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.round((endMs - startMs) / 60000) : null;

  const via = f.via?.replace(/^via\s+/i, "").trim();
  return {
    airline: AIRLINE_LABEL,
    flightNumber: f.fltnum ?? null,
    departureTime: dep.time,
    arrivalTime: arr?.time ?? null,
    date: dep.date || query.date,
    durationMinutes,
    fare: fares.length > 0 ? Math.min(...fares) : null,
    currency: "NGN",
    seatStatus: via ? `1 stop via ${titleCase(via)}` : "Non-stop",
    fareClasses,
    raw: JSON.stringify({ flightNumber: f.fltnum, via: f.via, stdinutc: f.stdinutc }),
  };
}

export async function searchOverlandFlights(query: FlightSearchQuery): Promise<FlightSearchResult> {
  const origin = query.origin.toUpperCase();
  const destination = query.destination.toUpperCase();
  const empty: FlightSearchResult = { query, options: [], searchedAt: new Date().toISOString() };
  // Not an Overland route: answer instantly instead of opening a browser.
  if (!OVERLAND_AIRPORTS.has(origin) || !OVERLAND_AIRPORTS.has(destination) || origin === destination) return empty;

  const browser = await getBrowser();
  const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  await context.route("**/*", (route) => {
    const type = route.request().resourceType();
    if (type === "image" || type === "font" || type === "media") return route.abort();
    return route.continue();
  });

  try {
    const page = await context.newPage();
    const flightsResponse = page.waitForResponse((r) => r.url().includes("flightList.php") && r.url().includes("flightsPull"), {
      timeout: PAGE_TIMEOUT_MS,
    });
    const doc = await page.goto(overlandResultsUrl(origin, destination, query.date), {
      waitUntil: "domcontentloaded",
      timeout: PAGE_TIMEOUT_MS,
    });

    const res = await flightsResponse.catch(async () => {
      const title = await page.title().catch(() => "");
      const html = (await page.content().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
      console.error(`[overland] results did not load — HTTP ${doc?.status()} title="${title}" html: ${html}`);
      const blocked = /incapsula|imperva|_Incapsula_Resource|request unsuccessful/i.test(html);
      throw new Error(
        blocked
          ? "Overland's site blocked the automated browser (Imperva bot check)"
          : `Overland results did not load (HTTP ${doc?.status()}, page title: "${title}")`
      );
    });
    const body = await res.text();
    let data: { outbound?: OverlandFlight[] };
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error(`Overland returned a non-JSON response (HTTP ${res.status()})`);
    }

    const options = (data.outbound ?? [])
      .filter((f) => f.fromcode === origin && f.tocode === destination)
      .map((f) => toOption(f, query))
      .filter((o): o is FlightOption => o !== null && o.date === query.date);
    console.log(`[overland] ${origin}-${destination} ${query.date}: ${options.length} flight(s)`);
    return { query, options, searchedAt: new Date().toISOString() };
  } finally {
    await context.close().catch(() => {});
  }
}
