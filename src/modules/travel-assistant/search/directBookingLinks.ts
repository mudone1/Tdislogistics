import { buildCraneQuoteLink } from "./craneQuoteLink";
import { OVERLAND_AIRPORTS, overlandResultsUrl } from "./overland/overlandSite";

// Air Peace, Ibom Air, Aero and Arik can't be searched automatically (their
// crane.aero booking sites show a Cloudflare check to automated browsers).
// Quotes instead carry a short link per airline that opens the airline's own
// results page with the route and date already filled in. A person's own
// browser passes that check normally.
//
// Short link:  <app>/go/<code>/<FROM>-<TO>-<YYYYMMDD>   e.g. /go/ap/LOS-ABV-20261210
// It redirects to the airline's full booking URL (see src/app/go/...).

// Overland Airways: its site (AeroCRS, behind Imperva) shows a bot check to
// the automated browser on Railway (confirmed 2026-12-04), so it gets a link
// too. Its own results page opens fine in a person's browser.
export type DirectLinkAirline = "AIRPEACE" | "IBOM" | "AERO" | "ARIK" | "OVERLAND";

interface DirectLinkConfig {
  name: string;
  code: string;
  // Airports the airline flies to. A link is only added when both ends of
  // the route are in this list. Edit here when an airline's network changes.
  airports: Set<string>;
}

export const DIRECT_LINK_AIRLINES: Record<DirectLinkAirline, DirectLinkConfig> = {
  AIRPEACE: {
    name: "Air Peace",
    code: "ap",
    airports: new Set([
      "LOS", "ABV", "PHC", "ENU", "QOW", "CBQ", "BNI", "KAN", "ABB", "QUO", "QRW", "YOL", "MIU", "JOS",
      "SKO", "ILR", "AKR", "GMO", "KAD", "BCU", "ANA",
      "ACC", "DKR", "BJL", "FNA", "ROB", "ABJ", "DLA", "JNB", "LGW", "DXB", "SHJ",
    ]),
  },
  IBOM: {
    name: "Ibom Air",
    code: "ibom",
    airports: new Set(["QUO", "LOS", "ABV", "PHC", "CBQ", "ENU", "ACC"]),
  },
  AERO: {
    name: "Aero Contractors",
    code: "aero",
    airports: new Set(["LOS", "ABV", "PHC", "BNI", "QOW", "ENU", "KAN", "ABB", "CBQ", "QUO"]),
  },
  ARIK: {
    name: "Arik Air",
    code: "arik",
    airports: new Set([
      "LOS", "ABV", "PHC", "ENU", "QOW", "CBQ", "BNI", "ABB", "QRW", "KAN", "YOL", "MIU", "JOS", "SKO",
      "ILR", "AKR", "ACC", "DKR", "BJL", "FNA", "ROB",
    ]),
  },
  OVERLAND: {
    name: "Overland Airways",
    code: "ov",
    airports: OVERLAND_AIRPORTS,
  },
};

// London: Air Peace flies Gatwick, so any London airport maps to LGW.
function airportFor(airline: DirectLinkAirline, code: string): string {
  const c = code.toUpperCase();
  if (airline === "AIRPEACE" && (c === "LON" || c === "LHR" || c === "LCY" || c === "STN")) return "LGW";
  return c;
}

export function airlineForShortCode(code: string): DirectLinkAirline | null {
  const entry = (Object.entries(DIRECT_LINK_AIRLINES) as [DirectLinkAirline, DirectLinkConfig][]).find(
    ([, cfg]) => cfg.code === code.toLowerCase()
  );
  return entry ? entry[0] : null;
}

function isoToDotDDMMYYYY(dateISO: string): string {
  const [y, m, d] = dateISO.split("-");
  return `${d}.${m}.${y}`;
}

// Full booking-site URL with route and date filled in.
export function directBookingUrl(airline: DirectLinkAirline, origin: string, destination: string, dateISO: string): string {
  const from = airportFor(airline, origin);
  const to = airportFor(airline, destination);
  if (airline === "OVERLAND") {
    return overlandResultsUrl(from, to, dateISO);
  }
  if (airline === "AERO" || airline === "ARIK") {
    return buildCraneQuoteLink(airline, from, to, dateISO, false, null);
  }
  const host = airline === "AIRPEACE" ? "book-airpeace.crane.aero" : "book-ibomair.crane.aero";
  const params = new URLSearchParams({
    tripType: "ONE_WAY",
    depPort: from,
    arrPort: to,
    departureDate: isoToDotDDMMYYYY(dateISO),
    adult: "1",
    child: "0",
    infant: "0",
    currency: "NGN",
    lang: "en",
  });
  return `https://${host}/ibe/availability?${params.toString()}`;
}

function appBaseUrl(): string {
  const configured = process.env.PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "https://www.tdislogistics.agency";
}

export function directBookingShortLink(airline: DirectLinkAirline, origin: string, destination: string, dateISO: string): string {
  const cfg = DIRECT_LINK_AIRLINES[airline];
  return `${appBaseUrl()}/go/${cfg.code}/${origin.toUpperCase()}-${destination.toUpperCase()}-${dateISO.replace(/-/g, "")}`;
}

export function airlinesServingRoute(origin: string, destination: string): DirectLinkAirline[] {
  return (Object.keys(DIRECT_LINK_AIRLINES) as DirectLinkAirline[]).filter((airline) => {
    const airports = DIRECT_LINK_AIRLINES[airline].airports;
    const from = airportFor(airline, origin);
    const to = airportFor(airline, destination);
    return from !== to && airports.has(from) && airports.has(to);
  });
}

// One line per airline that flies the route, e.g.
//   *AIR PEACE*: https://.../go/ap/LOS-ABV-20261210
// Empty string when none of the four fly it.
// Airlines whose fares come from FlyBro (domestic routes only). Their keys
// match the connector's searcher keys.
export const FLYBRO_AIRLINES: DirectLinkAirline[] = ["AIRPEACE", "AERO", "IBOM", "ARIK"];

// Overland: booking link only (FlyBro has no Overland fares). The connector checks FlyBro for
// whether they fly the route; their links are shown only then.
export const LINK_CHECK_AIRLINES: DirectLinkAirline[] = ["OVERLAND"];

// The WhatsApp quote signs in to these airlines' own sites when FlyBro has no
// price, instead of sending a link (Overland since 2026-12-24).
export const SIGN_IN_AIRLINES: DirectLinkAirline[] = [...FLYBRO_AIRLINES, ...LINK_CHECK_AIRLINES];

export function flyBroAirlinesForRoute(origin: string, destination: string): DirectLinkAirline[] {
  return airlinesServingRoute(origin, destination).filter((a) => FLYBRO_AIRLINES.includes(a));
}

export function directLinkAirlineName(airline: DirectLinkAirline): string {
  return DIRECT_LINK_AIRLINES[airline].name;
}

// skipAirlines: left out (live fares already in the quote, or the airline
// doesn't fly the route). addAirlines: known to fly the route even if the
// airport lists above don't say so.
export function directBookingLinksBlock(
  origin: string,
  destination: string,
  dateISO: string,
  skipAirlines: ReadonlySet<string> = new Set(),
  addAirlines: ReadonlySet<string> = new Set()
): string {
  const serving = new Set<string>([...airlinesServingRoute(origin, destination), ...addAirlines]);
  const airlines = (Object.keys(DIRECT_LINK_AIRLINES) as DirectLinkAirline[]).filter(
    (a) => serving.has(a) && !skipAirlines.has(a)
  );
  if (airlines.length === 0) return "";
  return airlines
    .map((a) => `*${DIRECT_LINK_AIRLINES[a].name.toUpperCase()}*: ${directBookingShortLink(a, origin, destination, dateISO)}`)
    .join("\n");
}
