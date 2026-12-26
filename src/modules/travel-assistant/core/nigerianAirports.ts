import { sameAirport } from "./airportCodes";

/** Nigerian airports, one list for the quotes, the bookings and the agent portals. */
export const NIGERIAN_DOMESTIC_AIRPORT_CODES = new Set([
  "LOS", "ABV", "PHC", "KAN", "ENU", "CBQ", "ILR", "JOS", "MIU", "QOW",
  "SKO", "MDI", "BNI", "AKR", "YOL", "ABB", "ZAR", "KAD", "GMO", "IBA",
  "QUO", "QRW", "BCU", // Uyo, Warri, Bauchi
  // Served by United / XeJet / ValueJet / Overland (domesticRoutes.json):
  // Anambra, Ekiti, Yenagoa, Gusau, Ogun (Gateway), Jalingo, Minna, Katsina.
  "ANA", "EKK", "BIA", "QUS", "GWI", "JAL", "MXJ", "DKA",
]);

const isNigerian = (code: string) =>
  NIGERIAN_DOMESTIC_AIRPORT_CODES.has(code.toUpperCase()) || sameAirport("ANA", code.toUpperCase());

/** One end of the flight (or both) is outside Nigeria. */
export const isAbroad = (from: string, to: string): boolean => !isNigerian(from) || !isNigerian(to);

// West and Central African places Nigerian airlines fly to: Accra, Dakar,
// Banjul, Freetown, Monrovia, Abidjan, Douala, Cotonou, Lome.
const REGIONAL = new Set(["ACC", "DKR", "DSS", "BJL", "FNA", "ROB", "ABJ", "DLA", "COO", "LFW"]);

/**
 * A regional route (Nigeria to a nearby country, or back): the Nigerian
 * airlines' fares come from their own sites (TDIS, 2026-12-26).
 */
export const isRegional = (from: string, to: string): boolean =>
  (isNigerian(from) && REGIONAL.has(to.toUpperCase())) || (isNigerian(to) && REGIONAL.has(from.toUpperCase()));
