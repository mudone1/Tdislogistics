import { ALL_AIRLINES } from "@/modules/travel-assistant/core/airlines";
import { DIRECT_LINK_AIRLINES, type DirectLinkAirline } from "@/modules/travel-assistant/search/directBookingLinks";
import { isInternationalRoute } from "./airports";

// Airlines with a live, automatic search in the connector service. Taken
// from the bot's own list so Skyline searches exactly the airlines the bot
// searches; TRAVELATAL (international fares) is added for international
// routes, as the bot does.
export const LIVE_AIRLINE_KEYS: readonly string[] = ALL_AIRLINES;
export const INTERNATIONAL_KEY = "TRAVELATAL";

export function liveAirlinesForRoute(origin: string, destination: string): string[] {
  return isInternationalRoute(origin, destination) ? [...LIVE_AIRLINE_KEYS, INTERNATIONAL_KEY] : [...LIVE_AIRLINE_KEYS];
}

// Airlines whose sites block automated search: no automatic fare, shown as
// "fare on request". Route coverage comes from the bot's directBookingLinks.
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
  return file ? `/skyline/airlines/${file}` : null;
}

export function airlineInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
