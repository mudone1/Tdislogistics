// Public configuration (safe for the browser). The page adds no charges of
// its own: fares, markups and charges come from the existing TDIS pricing.
// Child and infant fares follow each airline's published rule
// (lib/fareRules.ts).
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : fallback;
};

export const PRICING_CONFIG = {
  quoteValidityHours: num(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_QUOTE_VALIDITY_HOURS, 24),
};

// TDIS contact details (given by TDIS, 9 December 2026). An env setting overrides each one.
const or = (v: string | undefined, fallback: string) => (v && v.trim() ? v.trim() : fallback);

export const CONTACT = {
  company: "TDIS Logistics",
  rc: "RC 1272162",
  phone: or(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_PHONE, "+234 814 684 1993"),
  whatsapp: or(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_WHATSAPP, "+234 814 684 1993"),
  email: or(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_EMAIL, "contactus@tdislogistics.com"),
  instagram: or(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_INSTAGRAM, "@tdis.logistcis"),
  /** Optional: shown in the page footer only when set. */
  address: or(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_ADDRESS, ""),
};
