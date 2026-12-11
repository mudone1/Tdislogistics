import { describe, expect, it } from "vitest";
import { CONTACT } from "@/flights/lib/config";
import { contactLines, displayRef, emptyCustomBrand, filePrefix, normalizeHex, resolveBrand, TDIS_BRAND, TDIS_COLORS } from "./brand";
import { contrast, TDIS_THEME, themeFor } from "./theme";

describe("TDIS is the default brand", () => {
  it("TDIS mode always gives TDIS_BRAND, whatever was typed in the custom form", () => {
    const custom = { ...emptyCustomBrand(), company: "Acme Travel", phone: "0800" };
    expect(resolveBrand("tdis", custom)).toBe(TDIS_BRAND);
    expect(resolveBrand("custom", null)).toBe(TDIS_BRAND);
  });

  it("carries today's TDIS details and footer wording", () => {
    expect(TDIS_BRAND.company).toBe(CONTACT.company);
    expect(contactLines(TDIS_BRAND)).toEqual({
      left: [CONTACT.company, CONTACT.rc],
      right: [`Call or WhatsApp ${CONTACT.phone}`, `${CONTACT.email}  ·  Instagram ${CONTACT.instagram}`],
    });
    expect(filePrefix(TDIS_BRAND)).toBe("TDIS");
    expect(displayRef(TDIS_BRAND, "TDIS-261211-AB12")).toBe("TDIS-261211-AB12");
  });

  it("TDIS colours give exactly today's image colours", () => {
    expect(themeFor(TDIS_COLORS)).toBe(TDIS_THEME);
    expect(TDIS_THEME.headStart).toBe("#002A90");
    expect(TDIS_THEME.foot).toBe("#001576");
  });

  it("a custom brand never changes TDIS_BRAND", () => {
    const before = JSON.stringify(TDIS_BRAND);
    resolveBrand("custom", { ...emptyCustomBrand(), company: "Acme", colors: { ...TDIS_COLORS, primary: "#ff0000" } });
    expect(JSON.stringify(TDIS_BRAND)).toBe(before);
    expect(Object.isFrozen(TDIS_BRAND)).toBe(true);
  });
});

describe("custom brand", () => {
  it("replaces the company details and leaves out what's missing", () => {
    const b = resolveBrand("custom", { ...emptyCustomBrand(), company: "  Acme Travel  ", phone: "0801 234 5678", email: "hi@acme.ng" });
    expect(b.kind).toBe("custom");
    expect(contactLines(b)).toEqual({ left: ["Acme Travel"], right: ["Call 0801 234 5678", "hi@acme.ng"] });
    expect(filePrefix(b)).toBe("Acme-Travel");
    expect(displayRef(b, "TDIS-261211-AB12")).toBe("Ref 261211-AB12");
  });

  it("different phone and WhatsApp numbers are both shown; website and social join the email line", () => {
    const b = resolveBrand("custom", { ...emptyCustomBrand(), company: "A", phone: "1", whatsapp: "2", website: "acme.ng", social: "Instagram @acme", rc: "RC 99" });
    expect(contactLines(b)).toEqual({ left: ["A", "RC 99"], right: ["Call 1  ·  WhatsApp 2", "acme.ng  ·  Instagram @acme"] });
  });

  it("no company name falls back to a placeholder, and empty contact gives no lines", () => {
    const b = resolveBrand("custom", emptyCustomBrand());
    expect(contactLines(b)).toEqual({ left: ["Your company"], right: [] });
  });

  it("bad colours fall back to TDIS; short hex is accepted", () => {
    expect(normalizeHex("abc")).toBe("#aabbcc");
    expect(normalizeHex("#12345g")).toBeNull();
    const b = resolveBrand("custom", { ...emptyCustomBrand(), colors: { ...TDIS_COLORS, primary: "red", accent: "#0a0" } });
    expect(b.colors.primary).toBe(TDIS_COLORS.primary);
    expect(b.colors.accent).toBe("#00aa00");
  });
});

describe("custom colours stay readable", () => {
  it("light header colours get dark header text; dark ones get white", () => {
    expect(themeFor({ ...TDIS_COLORS, primary: "#ffe066", secondary: "#fff3b0" }).onHead).not.toBe("#ffffff");
    expect(themeFor({ ...TDIS_COLORS, primary: "#5a0b0b", secondary: "#8a1c1c" }).onHead).toBe("#ffffff");
  });

  it("a very light accent or text colour is darkened for use on the light page", () => {
    const t = themeFor({ ...TDIS_COLORS, accent: "#ffee99", text: "#dddddd" });
    expect(contrast(t.accent, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(t.ink, t.page)).toBeGreaterThanOrEqual(7);
  });

  it("footer text is readable on a light footer", () => {
    const t = themeFor({ ...TDIS_COLORS, footer: "#f5f5f5" });
    expect(contrast(t.onFoot, "#f5f5f5")).toBeGreaterThanOrEqual(4.5);
  });
});
