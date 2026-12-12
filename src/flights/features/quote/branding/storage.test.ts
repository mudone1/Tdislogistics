import { describe, expect, it } from "vitest";
import { emptyCustomBrand, TDIS_BRAND, TDIS_COLORS } from "./brand";
import { createLocalBrandStore, hasContent, LEGACY_KEY, PROFILE_KEY, sanitizeCustomBrand } from "./storage";

class FakeStorage implements Storage {
  data = new Map<string, string>();
  quota = Infinity;
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) {
    if (v.length > this.quota) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    this.data.set(k, String(v));
  }
}

const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const acme = () => ({
  ...emptyCustomBrand(), company: "Acme Travel", logo: LOGO, phone: "+234 801 234 5678", whatsapp: "+234 809 000 1111",
  email: "hi@acme.test", website: "acme.test", social: "Instagram @acme", rc: "RC 1", colors: { primary: "#0f766e", secondary: "#14b8a6", accent: "#f59e0b", text: "#0d143c", footer: "#134e4a" },
});
const fixedNow = () => new Date("2026-12-12T10:00:00Z");

describe("branding profile store", () => {
  it("saves every field, logo included, and reads it back after a 'restart'", () => {
    const s = new FakeStorage();
    expect(createLocalBrandStore(() => s, fixedNow).save(acme()).ok).toBe(true);
    // A new store over the same storage = a later visit.
    const r = createLocalBrandStore(() => s, fixedNow).load();
    expect(r.status).toBe("loaded");
    if (r.status === "loaded") {
      expect(r.profile.brand).toEqual(acme());
      expect(r.profile.savedAt).toBe("2026-12-12T10:00:00.000Z");
    }
  });

  it("keeps one profile: saving again replaces it", () => {
    const s = new FakeStorage(), store = createLocalBrandStore(() => s);
    store.save(acme());
    store.save({ ...acme(), company: "Acme Holidays" });
    expect(s.length).toBe(1);
    const r = store.load();
    expect(r.status === "loaded" && r.profile.brand.company).toBe("Acme Holidays");
  });

  it("clear removes it; nothing saved reads as none", () => {
    const s = new FakeStorage(), store = createLocalBrandStore(() => s);
    expect(store.load().status).toBe("none");
    store.save(acme()); store.clear();
    expect(store.load().status).toBe("none");
    expect(s.length).toBe(0);
  });

  it("drops a corrupted profile instead of failing", () => {
    for (const bad of ["{not json", "[]", "null", JSON.stringify({ version: 1, brand: acme() }), JSON.stringify({ version: 2, brand: "x" })]) {
      const s = new FakeStorage(); s.setItem(PROFILE_KEY, bad);
      expect(createLocalBrandStore(() => s).load().status).toBe("corrupt");
      expect(s.getItem(PROFILE_KEY)).toBeNull();
    }
  });

  it("validates what it reads: bad colours, foreign logos and over-long text are cleaned", () => {
    const s = new FakeStorage();
    s.setItem(PROFILE_KEY, JSON.stringify({ version: 2, savedAt: "nonsense", brand: {
      company: "A".repeat(200), logo: "https://evil.example/logo.png", phone: 42, colors: { primary: "red", accent: "#ABC" },
    } }));
    const r = createLocalBrandStore(() => s, fixedNow).load();
    expect(r.status).toBe("loaded");
    if (r.status !== "loaded") return;
    expect(r.profile.brand.company).toHaveLength(80);
    expect(r.profile.brand.logo).toBeNull();
    expect(r.profile.brand.phone).toBe("");
    expect(r.profile.brand.colors.primary).toBe(TDIS_COLORS.primary);
    expect(r.profile.brand.colors.accent).toBe("#aabbcc");
    expect(r.profile.savedAt).toBe("2026-12-12T10:00:00.000Z");
  });

  it("moves a profile saved by the first release to the new format", () => {
    const s = new FakeStorage(); s.setItem(LEGACY_KEY, JSON.stringify(acme()));
    const r = createLocalBrandStore(() => s).load();
    expect(r.status === "loaded" && r.profile.brand.company).toBe("Acme Travel");
    expect(s.getItem(LEGACY_KEY)).toBeNull();
    expect(s.getItem(PROFILE_KEY)).not.toBeNull();
  });

  it("reports blocked or full storage without throwing", () => {
    const blocked = createLocalBrandStore(() => null);
    expect(blocked.load().status).toBe("unavailable");
    expect(blocked.save(acme())).toEqual({ ok: false, reason: "unavailable" });
    expect(() => blocked.clear()).not.toThrow();
    const s = new FakeStorage(); s.quota = 100;
    expect(createLocalBrandStore(() => s).save(acme())).toEqual({ ok: false, reason: "full" });
  });

  it("never changes the TDIS default brand", () => {
    const before = JSON.stringify(TDIS_BRAND);
    const s = new FakeStorage(), store = createLocalBrandStore(() => s);
    store.save(acme()); store.load(); store.clear();
    expect(JSON.stringify(TDIS_BRAND)).toBe(before);
    expect(Object.isFrozen(TDIS_BRAND)).toBe(true);
  });

  it("hasContent: a blank form isn't worth saving; any detail or colour is", () => {
    expect(hasContent(emptyCustomBrand())).toBe(false);
    expect(hasContent({ ...emptyCustomBrand(), email: "a@b.c" })).toBe(true);
    expect(hasContent({ ...emptyCustomBrand(), colors: { ...TDIS_COLORS, accent: "#000000" } })).toBe(true);
    expect(sanitizeCustomBrand("nope")).toBeNull();
  });
});
