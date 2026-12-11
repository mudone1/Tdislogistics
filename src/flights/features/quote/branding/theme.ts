// Turns a brand's five colours into every colour the images draw with, and
// keeps text readable: text on the header, footer and TOTAL bar switches
// between white and dark, and colours used for text on the light body are
// darkened until they pass contrast checks (WCAG ratios).
import { TDIS_COLORS, type BrandColors } from "./brand";

export interface Theme {
  /** Header gradient. */
  headStart: string; headEnd: string;
  /** Text on the header band. */
  onHead: string; onHeadSoft: string;
  /** Footer band and TOTAL bar. */
  foot: string; onFoot: string; onFootSoft: string;
  /** Section labels, initials, OUTBOUND badge text. */
  label: string;
  /** Accent (cheapest fare, plane), its lighter tones. */
  accent: string; accentLight: string; accentPale: string;
  /** Badges. */
  badgeOut: string; badgeRet: string; badgeRetText: string;
  page: string; ink: string; grey: string; line: string; white: string;
}

/** The TDIS images as they are today: exact colours, unchanged by any maths. */
export const TDIS_THEME: Theme = Object.freeze({
  headStart: "#002A90", headEnd: "#315BB5",
  onHead: "#FFFFFF", onHeadSoft: "rgba(255,255,255,0.88)",
  foot: "#001576", onFoot: "#FFFFFF", onFootSoft: "rgba(255,255,255,0.88)",
  label: "#002A90",
  accent: "#C07C4C", accentLight: "#D9A06B", accentPale: "#F4E6D8",
  badgeOut: "#E3EAF8", badgeRet: "#F6EDE4", badgeRetText: "#8B5E3C",
  page: "#F3F6F8", ink: "#0D143C", grey: "#6B7C89", line: "#E3E9EE", white: "#FFFFFF",
});

type RGB = [number, number, number];
const rgb = (hex: string): RGB => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hex = ([r, g, b]: RGB) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
/** Blend a toward b by t (0..1). */
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as RGB); };

export function luminance(color: string): number {
  const c = rgb(color).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

const DARK = "#111827";

/** White or near-black, whichever reads better on every one of the backgrounds. */
export function textOn(...bgs: string[]): string {
  const worst = (fg: string) => Math.min(...bgs.map((b) => contrast(fg, b)));
  return worst("#ffffff") >= worst(DARK) ? "#ffffff" : DARK;
}

/** Darken (or lighten, on dark backgrounds) `fg` until it reaches `ratio` against `bg`. */
export function ensureContrast(fg: string, bg: string, ratio: number): string {
  if (contrast(fg, bg) >= ratio) return fg;
  const toward = luminance(bg) > 0.5 ? "#000000" : "#ffffff";
  for (let t = 0.05; t <= 1; t += 0.05) { const c = mix(fg, toward, t); if (contrast(c, bg) >= ratio) return c; }
  return toward;
}

const same = (a: BrandColors, b: BrandColors) => (Object.keys(a) as (keyof BrandColors)[]).every((k) => a[k].toLowerCase() === b[k].toLowerCase());

export function themeFor(colors: BrandColors): Theme {
  if (same(colors, TDIS_COLORS)) return TDIS_THEME;
  const page = TDIS_THEME.page, white = "#ffffff";
  const onHead = textOn(colors.primary, colors.secondary);
  const onFoot = textOn(colors.footer);
  const soft = (c: string) => (c === "#ffffff" ? "rgba(255,255,255,0.88)" : "rgba(17,24,39,0.78)");
  // Accent is used for the cheapest price (text on white) and the plane: keep it at least 3:1.
  const accent = ensureContrast(colors.accent, white, 3);
  return {
    headStart: colors.primary, headEnd: colors.secondary,
    onHead, onHeadSoft: soft(onHead),
    foot: colors.footer, onFoot, onFootSoft: soft(onFoot),
    label: ensureContrast(colors.primary, white, 4.5),
    accent, accentLight: mix(accent, white, 0.3), accentPale: mix(accent, white, 0.85),
    badgeOut: mix(colors.primary, white, 0.88), badgeRet: mix(accent, white, 0.86), badgeRetText: ensureContrast(mix(accent, "#000000", 0.35), mix(accent, white, 0.86), 4.5),
    page, ink: ensureContrast(colors.text, page, 7), grey: TDIS_THEME.grey, line: TDIS_THEME.line, white,
  };
}

/** Readability warnings for the colour form (shown, not blocking: we fix them in the image). */
export function colorWarnings(colors: BrandColors): string[] {
  const w: string[] = [];
  if (contrast(colors.text, TDIS_THEME.page) < 4.5) w.push("Text colour is too light to read on the page, so it is darkened in the image.");
  if (contrast(colors.accent, "#ffffff") < 3) w.push("Accent colour is very light, so prices use a darker shade of it.");
  return w;
}
