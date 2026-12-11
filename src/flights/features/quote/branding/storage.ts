// A company's branding is remembered on this device only, so an agency
// doesn't retype it for every quote. It is stored apart from TDIS_BRAND and
// never changes it; every download still starts on TDIS branding.
import { emptyCustomBrand, normalizeHex, TDIS_COLORS, type BrandColors, type CustomBrandInput } from "./brand";

const KEY = "tdis-flights-custom-brand-v1";

export function loadCustomBrand(): CustomBrandInput {
  const blank = emptyCustomBrand();
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    if (!raw) return blank;
    const v = JSON.parse(raw) as Partial<CustomBrandInput>;
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    const colors = Object.fromEntries((Object.keys(TDIS_COLORS) as (keyof BrandColors)[])
      .map((k) => [k, normalizeHex(str(v.colors?.[k])) ?? TDIS_COLORS[k]])) as unknown as BrandColors;
    return {
      company: str(v.company), logo: typeof v.logo === "string" && v.logo.startsWith("data:image/") ? v.logo : null,
      phone: str(v.phone), whatsapp: str(v.whatsapp), email: str(v.email), website: str(v.website),
      social: str(v.social), rc: str(v.rc), colors, watermark: v.watermark !== false,
    };
  } catch {
    return blank;
  }
}

export function saveCustomBrand(b: CustomBrandInput): void {
  try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* storage full or blocked: keep it for this visit only */ }
}

export function clearCustomBrand(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
