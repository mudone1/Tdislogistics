// Public configuration (safe for the browser). Pricing values are
// placeholders until the open decisions in docs/flights/01 §8 are settled.
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : fallback;
};

export const PRICING_CONFIG = {
  serviceChargePerPax: num(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_SERVICE_CHARGE_PER_PAX_NGN, 0),
  childFarePercent: num(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_CHILD_FARE_PERCENT, 100),
  infantFarePercent: num(process.env.NEXT_PUBLIC_TDIS_FLIGHTS_INFANT_FARE_PERCENT, 10),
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
