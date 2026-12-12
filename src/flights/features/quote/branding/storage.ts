// A company's branding profile, remembered in this browser so an agency
// doesn't re-upload its logo or retype its details for every quote.
//
// - Stored apart from TDIS_BRAND, which it never changes; every download
//   still opens on TDIS branding until "My company" is chosen.
// - One profile per browser: saving replaces it, it is never duplicated.
// - Everything read back is validated; anything unreadable is dropped.
// - BrandProfileStore is the seam for a future account-based / cloud store:
//   the panel only talks to this interface.
import { emptyCustomBrand, normalizeHex, TDIS_COLORS, type BrandColors, type CustomBrandInput } from "./brand";

export const PROFILE_KEY = "tdis-flights-brand-profile-v2";
/** Key used by the first release (the bare form, no envelope); read once and moved. */
export const LEGACY_KEY = "tdis-flights-custom-brand-v1";
/** Logos above this (as a data: URL) are not accepted back from storage. */
export const MAX_STORED_LOGO_CHARS = 1_500_000;

export interface SavedProfile {
  version: 2;
  /** ISO time of the last save. */
  savedAt: string;
  brand: CustomBrandInput;
}

export type LoadResult =
  | { status: "none" }
  | { status: "loaded"; profile: SavedProfile }
  /** Something was stored but couldn't be read; it has been removed. */
  | { status: "corrupt" }
  /** The browser blocks storage (private mode, settings): this visit only. */
  | { status: "unavailable" };

export type SaveResult = { ok: true; profile: SavedProfile } | { ok: false; reason: "full" | "unavailable" };

export interface BrandProfileStore {
  load(): LoadResult;
  save(brand: CustomBrandInput): SaveResult;
  clear(): void;
}

const LIMITS: Record<Exclude<keyof CustomBrandInput, "logo" | "colors" | "watermark">, number> = {
  company: 80, phone: 30, whatsapp: 30, email: 60, website: 60, social: 60, rc: 30,
};
const LOGO_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

/** A clean CustomBrandInput from anything, or null when it isn't a branding object at all. */
export function sanitizeCustomBrand(v: unknown): CustomBrandInput | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out = emptyCustomBrand();
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    out[k] = typeof o[k] === "string" ? (o[k] as string).slice(0, LIMITS[k]) : "";
  }
  const logo = o.logo;
  out.logo = typeof logo === "string" && logo.length <= MAX_STORED_LOGO_CHARS && LOGO_URL.test(logo) ? logo : null;
  const colors = (o.colors && typeof o.colors === "object" ? o.colors : {}) as Record<string, unknown>;
  out.colors = Object.fromEntries((Object.keys(TDIS_COLORS) as (keyof BrandColors)[])
    .map((k) => [k, (typeof colors[k] === "string" && normalizeHex(colors[k] as string)) || TDIS_COLORS[k]])) as unknown as BrandColors;
  out.watermark = o.watermark !== false;
  return out;
}

/** True when the form holds anything worth keeping (not just the blank TDIS-coloured form). */
export function hasContent(b: CustomBrandInput): boolean {
  const blank = emptyCustomBrand();
  return Boolean(b.logo)
    || (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).some((k) => b[k].trim() !== "")
    || (Object.keys(TDIS_COLORS) as (keyof BrandColors)[]).some((k) => b.colors[k].toLowerCase() !== blank.colors[k].toLowerCase());
}

function isQuotaError(e: unknown): boolean {
  const err = e as { name?: string; code?: number };
  return err?.name === "QuotaExceededError" || err?.name === "NS_ERROR_DOM_QUOTA_REACHED" || err?.code === 22 || err?.code === 1014;
}

/** The browser's localStorage, or null when it can't be used at all. */
function browserStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const probe = "__tdis_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

/** A profile store on top of a Storage (localStorage in the browser; a fake in tests). */
export function createLocalBrandStore(getStorage: () => Storage | null = browserStorage, now: () => Date = () => new Date()): BrandProfileStore {
  const store: BrandProfileStore = {
    load() {
      const s = getStorage();
      if (!s) return { status: "unavailable" };
      let raw: string | null;
      try { raw = s.getItem(PROFILE_KEY); } catch { return { status: "unavailable" }; }
      if (raw == null) {
        // Move a profile saved by the first release, once.
        let legacy: string | null = null;
        try { legacy = s.getItem(LEGACY_KEY); } catch { /* ignore */ }
        if (legacy == null) return { status: "none" };
        try { s.removeItem(LEGACY_KEY); } catch { /* ignore */ }
        try {
          const brand = sanitizeCustomBrand(JSON.parse(legacy));
          if (!brand || !hasContent(brand)) return { status: "none" };
          const saved = store.save(brand);
          return { status: "loaded", profile: saved.ok ? saved.profile : { version: 2, savedAt: now().toISOString(), brand } };
        } catch {
          return { status: "none" };
        }
      }
      try {
        const v = JSON.parse(raw) as Partial<SavedProfile>;
        const brand = v && v.version === 2 ? sanitizeCustomBrand(v.brand) : null;
        if (!brand) throw new Error("bad profile");
        const savedAt = typeof v.savedAt === "string" && !Number.isNaN(Date.parse(v.savedAt)) ? v.savedAt : now().toISOString();
        return { status: "loaded", profile: { version: 2, savedAt, brand } };
      } catch {
        try { s.removeItem(PROFILE_KEY); } catch { /* ignore */ }
        return { status: "corrupt" };
      }
    },
    save(brand) {
      const s = getStorage();
      if (!s) return { ok: false, reason: "unavailable" };
      const clean = sanitizeCustomBrand(brand) ?? emptyCustomBrand();
      const profile: SavedProfile = { version: 2, savedAt: now().toISOString(), brand: clean };
      try {
        s.setItem(PROFILE_KEY, JSON.stringify(profile));
        return { ok: true, profile };
      } catch (e) {
        return { ok: false, reason: isQuotaError(e) ? "full" : "unavailable" };
      }
    },
    clear() {
      const s = getStorage();
      if (!s) return;
      try { s.removeItem(PROFILE_KEY); s.removeItem(LEGACY_KEY); } catch { /* ignore */ }
    },
  };
  return store;
}

/** The store the site uses today: this browser only. */
export const brandStore: BrandProfileStore = createLocalBrandStore();
