// Branding for the downloaded quotation and flight-options images.
//
// TDIS_BRAND is the default and is what every download uses unless the
// visitor switches to their own company branding. A custom brand never
// replaces TDIS_BRAND: it is a separate object, merged over the defaults
// only for that download (see resolveBrand).
import { CONTACT } from "@/flights/lib/config";

export interface BrandColors {
  /** Header background (left / start of the gradient). */
  primary: string;
  /** Header gradient end. */
  secondary: string;
  /** Highlights: the cheapest fare, the plane, route lines. */
  accent: string;
  /** Main text on the light body of the image. */
  text: string;
  /** Footer band and the TOTAL bar. */
  footer: string;
}

export interface Brand {
  kind: "tdis" | "custom";
  company: string;
  /** Logo image URL (a site path or a data: URL from an upload). Null = company name in the logo box. */
  logo: string | null;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  /** Printed as typed, e.g. "Instagram @tdis.logistics". */
  social: string;
  /** Company registration number, e.g. "RC 1272162". */
  rc: string;
  colors: BrandColors;
  /** Faint logo watermark behind the flight details. */
  watermark: boolean;
}

/** The TDIS blues measured from the company flyer, with the copper accent. */
export const TDIS_COLORS: BrandColors = {
  primary: "#002A90",
  secondary: "#315BB5",
  accent: "#C07C4C",
  text: "#0D143C",
  footer: "#001576",
};

export const TDIS_LOGO = "/images/Tdis_logo.jpeg";

export const TDIS_BRAND: Brand = Object.freeze({
  kind: "tdis",
  company: CONTACT.company,
  logo: TDIS_LOGO,
  phone: CONTACT.phone,
  whatsapp: CONTACT.whatsapp,
  email: CONTACT.email,
  website: "",
  social: CONTACT.instagram ? `Instagram ${CONTACT.instagram}` : "",
  rc: CONTACT.rc,
  colors: Object.freeze({ ...TDIS_COLORS }),
  watermark: true,
}) as Brand;

/** What a visitor types in the "My company branding" form. */
export interface CustomBrandInput {
  company: string;
  logo: string | null;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  social: string;
  rc: string;
  colors: BrandColors;
  watermark: boolean;
}

/** A blank form: no TDIS details, TDIS colours as the starting palette. */
export function emptyCustomBrand(): CustomBrandInput {
  return { company: "", logo: null, phone: "", whatsapp: "", email: "", website: "", social: "", rc: "", colors: { ...TDIS_COLORS }, watermark: true };
}

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (s: string) => HEX.test(s.trim());

/** Accepts "#abc", "abc", "#AABBCC"; returns "#aabbcc" or null. */
export function normalizeHex(s: string): string | null {
  let t = s.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(t)) t = t.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : null;
}

/**
 * The brand a download uses. TDIS mode: TDIS_BRAND exactly. Custom mode: the
 * visitor's details; anything left empty stays empty (and is left out of the
 * image), except the company name, which falls back to "Your company" so the
 * footer is never blank. Invalid colours fall back to the TDIS colour.
 */
export function resolveBrand(mode: "tdis" | "custom", input: CustomBrandInput | null): Brand {
  if (mode === "tdis" || !input) return TDIS_BRAND;
  const t = (s: string, max = 80) => (s ?? "").trim().slice(0, max);
  const colors = Object.fromEntries(
    (Object.keys(TDIS_COLORS) as (keyof BrandColors)[]).map((k) => [k, normalizeHex(input.colors?.[k] ?? "") ?? TDIS_COLORS[k]])
  ) as unknown as BrandColors;
  return {
    kind: "custom",
    company: t(input.company, 80) || "Your company",
    logo: input.logo || null,
    phone: t(input.phone, 30),
    whatsapp: t(input.whatsapp, 30),
    email: t(input.email, 60),
    website: t(input.website, 60),
    social: t(input.social, 60),
    rc: t(input.rc, 30),
    colors,
    watermark: input.watermark !== false,
  };
}

/** Footer lines, leaving out anything missing. */
export function contactLines(b: Brand): { left: string[]; right: string[] } {
  const { phone, whatsapp } = b;
  const call = phone && whatsapp
    ? phone === whatsapp ? `Call or WhatsApp ${phone}` : `Call ${phone}  ·  WhatsApp ${whatsapp}`
    : phone ? `Call ${phone}` : whatsapp ? `WhatsApp ${whatsapp}` : "";
  const online = [b.email, b.website, b.social].filter(Boolean).join("  ·  ");
  return { left: [b.company, b.rc].filter(Boolean), right: [call, online].filter(Boolean) };
}

/** Safe file-name prefix: "TDIS" for TDIS, else the company name ("Acme-Travel"). */
export function filePrefix(b: Brand): string {
  if (b.kind === "tdis") return "TDIS";
  const s = b.company.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 40);
  return s || "Quote";
}

/** "TDIS-261211-AB12" for TDIS; custom brands drop the TDIS prefix. */
export function displayRef(b: Brand, ref: string): string {
  return b.kind === "tdis" ? ref : ref.replace(/^TDIS-/, "Ref ");
}
