import { DIRECT_LINK_AIRLINES, type DirectLinkAirline } from "@/modules/travel-assistant/search/directBookingLinks";

// Which airlines are searched live for a route is decided by the bot's own
// quote search (airlinesToQuery in travel-assistant/search/quoteSearch.ts).

// Airlines that fly a route but may have no automatic fare: the search
// service shows the ones not searched live as "fare on request". Route
// coverage comes from the bot's directBookingLinks.
export function onRequestAirlinesForRoute(origin: string, destination: string): { key: DirectLinkAirline; name: string }[] {
  return (Object.entries(DIRECT_LINK_AIRLINES) as [DirectLinkAirline, (typeof DIRECT_LINK_AIRLINES)[DirectLinkAirline]][])
    .filter(([, cfg]) => cfg.airports.has(origin) && cfg.airports.has(destination))
    .map(([key, cfg]) => ({ key, name: cfg.name }));
}

// Display names, as the connector's searchers label their results
// (FlightOption.airline), keyed by connector key.
export const AIRLINE_NAMES: Record<string, string> = {
  ENUGU: "Enugu Air",
  UNITED: "United Nigeria",
  XEJET: "XeJet",
  RANO: "Rano Air",
  VALUEJET: "ValueJet",
  OVERLAND: "Overland Airways",
  TRAVELATAL: "International",
  AIRPEACE: "Air Peace",
  IBOM: "Ibom Air",
  AERO: "Aero Contractors",
  ARIK: "Arik Air",
};

const LOGOS: Record<string, string> = {
  "enugu air": "ea_logo.svg",
  "united nigeria": "unn_logo.svg",
  xejet: "xe_logo.svg",
  "rano air": "rn_logo.svg",
  valuejet: "vj_logo.svg",
  "air peace": "p4_logo.svg",
  "ibom air": "z9_logo.svg",
  "arik air": "w3_logo.svg",
  "aero contractors": "ng_logo.svg",
};

export function airlineLogo(name: string): string | null {
  const file = LOGOS[name.trim().toLowerCase()];
  return file ? `/airline-logos/${file}` : null;
}

export function airlineInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
