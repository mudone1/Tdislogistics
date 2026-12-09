import { DIRECT_LINK_AIRLINES, LINK_CHECK_AIRLINES, type DirectLinkAirline } from "@/modules/travel-assistant/search/directBookingLinks";

// Which airlines are searched live for a route is decided by the bot's own
// quote search (airlinesToQuery in travel-assistant/search/quoteSearch.ts).

// Airlines that fly a route but may have no automatic fare: the search
// service shows the ones not searched live as "fare on request". Route
// coverage comes from the bot's directBookingLinks. Arik and Overland are
// checked live against FlyBro's route list (LINK_CHECK_AIRLINES), so they
// are added only when that check says they fly the route.
export function onRequestAirlinesForRoute(origin: string, destination: string): { key: DirectLinkAirline; name: string }[] {
  return (Object.entries(DIRECT_LINK_AIRLINES) as [DirectLinkAirline, (typeof DIRECT_LINK_AIRLINES)[DirectLinkAirline]][])
    .filter(([, cfg]) => cfg.airports.has(origin) && cfg.airports.has(destination))
    .map(([key, cfg]) => ({ key, name: cfg.name }));
}

/** Airlines whose live "search" is only a route check (no fares): Arik, Overland. */
export function isRouteCheckOnly(airlineKey: string): boolean {
  return (LINK_CHECK_AIRLINES as readonly string[]).includes(airlineKey);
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
  TRAVELATAL: "International airlines",
  GOOGLEFLIGHTS: "International airlines",
  AIRPEACE: "Air Peace",
  IBOM: "Ibom Air",
  AERO: "Aero Contractors",
  ARIK: "Arik Air",
};

// ---------------------------------------------------------------------------
// Airlines a customer can choose to search. Nigerian airlines carry their
// connector key (searched directly on domestic routes). On international
// routes every choice is searched through the bot's international search,
// and offers are matched to the choice by airline name.
// ---------------------------------------------------------------------------
export interface AirlineChoice {
  id: string;
  name: string;
  group: "Nigerian" | "International";
  /** Connector key for domestic searches. */
  key?: string;
  /** Lower-case name fragments that identify the airline in fare results. */
  match: string[];
}

const ng = (key: string, match: string[]): AirlineChoice => ({ id: key, name: AIRLINE_NAMES[key]!, group: "Nigerian", key, match });
const intl = (id: string, name: string, match: string[] = [name.toLowerCase()]): AirlineChoice => ({ id, name, group: "International", match });

export const AIRLINE_CHOICES: AirlineChoice[] = [
  ng("AIRPEACE", ["air peace"]),
  ng("UNITED", ["united nigeria"]),
  ng("IBOM", ["ibom air"]),
  ng("VALUEJET", ["valuejet", "value jet"]),
  ng("AERO", ["aero contractors", "aero"]),
  ng("ARIK", ["arik"]),
  ng("OVERLAND", ["overland"]),
  ng("ENUGU", ["enugu air"]),
  ng("XEJET", ["xejet", "xe jet"]),
  ng("RANO", ["rano air"]),
  intl("EMIRATES", "Emirates"),
  intl("QATAR", "Qatar Airways", ["qatar"]),
  intl("TURKISH", "Turkish Airlines", ["turkish"]),
  intl("ETHIOPIAN", "Ethiopian Airlines", ["ethiopian"]),
  intl("KENYA", "Kenya Airways", ["kenya airways"]),
  intl("EGYPTAIR", "EgyptAir", ["egyptair", "egypt air"]),
  intl("BRITISH", "British Airways", ["british airways"]),
  intl("VIRGIN", "Virgin Atlantic", ["virgin atlantic"]),
  intl("KLM", "KLM", ["klm"]),
  intl("AIRFRANCE", "Air France", ["air france"]),
  intl("LUFTHANSA", "Lufthansa", ["lufthansa"]),
  intl("RAM", "Royal Air Maroc", ["royal air maroc"]),
  intl("RWANDAIR", "RwandAir", ["rwandair"]),
  intl("ASKY", "ASKY Airlines", ["asky"]),
  intl("AWA", "Africa World Airlines", ["africa world"]),
  intl("SAUDIA", "Saudia", ["saudia", "saudi arabian"]),
  intl("MEA", "Middle East Airlines", ["middle east airlines", "mea"]),
  intl("DELTA", "Delta", ["delta"]),
  intl("UNITEDUS", "United Airlines", ["united airlines"]),
  intl("AIRCIV", "Air Côte d'Ivoire", ["air cote d'ivoire", "air côte d'ivoire"]),
];

const BY_ID = new Map(AIRLINE_CHOICES.map((a) => [a.id, a]));

export function airlineChoice(id: string): AirlineChoice | null {
  return BY_ID.get(id) ?? null;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();

/** Does this fare (airline name, connector key) belong to the chosen airline? */
export function offerMatchesChoice(offer: { airline: string; airlineKey: string }, choice: AirlineChoice): boolean {
  if (choice.key && offer.airlineKey === choice.key) return true;
  // "Ethiopian/flydubai" is matched on each operating airline.
  return offer.airline.split("/").some((part) => {
    const p = ` ${norm(part)} `;
    return choice.match.some((m) => p.includes(` ${norm(m)} `));
  });
}

/** The chosen airlines an offer belongs to (empty = none of them). */
export function offerMatchesAny(offer: { airline: string; airlineKey: string }, ids: string[]): boolean {
  return ids.some((id) => {
    const c = airlineChoice(id);
    return c != null && offerMatchesChoice(offer, c);
  });
}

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

// ---------------------------------------------------------------------------
// Airlines named in free text: the page's typed search and the WhatsApp /
// website bot both use this, so "airpeace", "Air Peace" and "air peace only"
// pick the same airline everywhere.
// ---------------------------------------------------------------------------
const plainText = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const escapeRe = (s: string) => s.replace(/[-/\^$*+?.()|[\]{}]/g, "\$&");

/** Every way of writing each airline, longest first ("air peace" before "aero"). */
const AIRLINE_TERMS: { term: string; id: string; re: RegExp }[] = AIRLINE_CHOICES
  .flatMap((c) => {
    const names = [c.name, ...c.match].map(plainText);
    // Also written as one word: "airpeace", "ibomair", "xejet".
    const terms = new Set([...names, ...names.filter((n) => n.includes(" ")).map((n) => n.replace(/ /g, ""))]);
    if (c.id === "UNITED") terms.add("united");
    return [...terms].map((term) => ({ term, id: c.id }));
  })
  .sort((a, b) => b.term.length - a.term.length)
  .map(({ term, id }) => ({
    term,
    id,
    // "United" alone is United Nigeria, but not "United Kingdom/States/Arab Emirates/Airlines".
    re: new RegExp(`(?<![a-z])${escapeRe(term)}(?![a-z])${term === "united" ? "(?! (?:kingdom|states|arab|airlines))" : ""}`, "g"),
  }));

/**
 * The airlines named in the text, in the order they appear, and the text
 * with those names blanked out (so "Ibom Air" is not also read as Uyo).
 * The text should already be lower case.
 */
export function findAirlineNames(text: string): { ids: string[]; rest: string } {
  const t = plainText(text);
  const found: { id: string; at: number }[] = [];
  let rest = t;
  for (const { id, re } of AIRLINE_TERMS) {
    re.lastIndex = 0;
    const m = re.exec(rest);
    if (!m) continue;
    if (!found.some((f) => f.id === id)) found.push({ id, at: m.index });
    rest = rest.replace(re, (x) => " ".repeat(x.length));
  }
  return { ids: found.sort((a, b) => a.at - b.at).map((f) => f.id), rest };
}

/** Ids of the airlines named in the text (empty = none named). */
export function airlinesNamedIn(text: string | null | undefined): string[] {
  return text ? findAirlineNames(text).ids : [];
}
