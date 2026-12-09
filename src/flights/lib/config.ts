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

const orConfirm = (v: string | undefined) => (v && v.trim() ? v.trim() : "to confirm");

export const CONTACT = {
  company: "TDIS Logistics",
  rc: "RC 1272162",
  phone: orConfirm(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_PHONE),
  whatsapp: orConfirm(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_WHATSAPP),
  email: orConfirm(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_EMAIL),
  address: orConfirm(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CONTACT_ADDRESS),
  site: orConfirm(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_SITE_URL),
};
