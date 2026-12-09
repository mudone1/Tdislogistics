import type { Passengers } from "./model";

export function paxSummary(p: Passengers): string {
  return [
    p.adults ? `${p.adults} Adult${p.adults > 1 ? "s" : ""}` : "",
    p.children ? `${p.children} Child${p.children > 1 ? "ren" : ""}` : "",
    p.infants ? `${p.infants} Infant${p.infants > 1 ? "s" : ""}` : "",
  ].filter(Boolean).join(", ");
}
