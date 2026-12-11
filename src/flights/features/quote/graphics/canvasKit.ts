// Drawing helpers shared by the quotation and comparison graphics.
// Graphics are 1080 px wide, drawn at 2× density. The quotation is 1080 × 1350
// (Instagram portrait); the options image is as tall as its flight list needs.
// Every colour, the logo and the contact details come from a Brand
// (branding/brand.ts), TDIS by default.
import { contactLines, type Brand } from "../branding/brand";
import type { Theme } from "../branding/theme";

export const GRAPHIC = { W: 1080, H: 1350, SCALE: 2 } as const;

const PLANE = "M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z";

export class Pen {
  /** t: the colours to draw with; h: the image height in px (1×). */
  constructor(readonly ctx: CanvasRenderingContext2D, readonly font: string, readonly t: Theme, readonly h: number) {}

  text(s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = "left", track = 0) {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${this.font}`;
    c.fillStyle = color;
    c.textAlign = align;
    (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${track}px`;
    c.fillText(s, x, y);
    (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
  }

  /** Text shortened with "…" to fit maxWidth. */
  fit(s: string, x: number, y: number, maxWidth: number, size: number, color: string, weight = 400, align: CanvasTextAlign = "left") {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${this.font}`;
    let t = s;
    while (t.length > 1 && c.measureText(t).width > maxWidth) t = t.slice(0, -2) + "…";
    this.text(t, x, y, size, color, weight, align);
  }

  width(s: string, size: number, weight = 400): number {
    this.ctx.font = `${weight} ${size}px ${this.font}`;
    return this.ctx.measureText(s).width;
  }

  rect(x: number, y: number, w: number, h: number, r: number | number[], fill?: string, stroke?: string) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = 2; c.stroke(); }
  }

  dashed(x1: number, y1: number, x2: number, y2: number, color: string, width = 2.5) {
    const c = this.ctx;
    c.save();
    c.setLineDash([7, 9]);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    c.restore();
  }

  plane(x: number, y: number, size: number, color: string) {
    const c = this.ctx;
    c.save();
    c.translate(x, y); c.scale(size / 24, size / 24); c.rotate(Math.PI / 2); c.translate(-12, -12);
    c.fillStyle = color; c.fill(new Path2D(PLANE));
    c.restore();
  }

  /** Wraps text to maxWidth; returns the y after the last line. */
  /** How many lines para() will wrap this text into. */
  lines(s: string, maxWidth: number, size: number, weight = 400): number {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${this.font}`;
    let n = 0, line = "";
    for (const word of s.split(" ")) {
      const test = line ? `${line} ${word}` : word;
      if (c.measureText(test).width > maxWidth && line) { n++; line = word; } else line = test;
    }
    return n + (line ? 1 : 0);
  }

  para(s: string, x: number, y: number, maxWidth: number, size: number, lineHeight: number, color: string, weight = 400): number {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${this.font}`;
    let line = "";
    for (const word of s.split(" ")) {
      const test = line ? `${line} ${word}` : word;
      if (c.measureText(test).width > maxWidth && line) { this.text(line, x, y, size, color, weight); y += lineHeight; line = word; }
      else line = test;
    }
    if (line) { this.text(line, x, y, size, color, weight); y += lineHeight; }
    return y;
  }

  image(img: HTMLImageElement | null | undefined, x: number, y: number, maxW: number, maxH: number) {
    if (!img || !img.naturalWidth) return;
    const k = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    this.ctx.drawImage(img, x + (maxW - w) / 2, y + (maxH - h) / 2, w, h);
  }

  /** Airline mark: logo in a white circle, or initials when we have no logo. */
  airlineMark(img: HTMLImageElement | null | undefined, initials: string, cx: number, cy: number, r: number) {
    const c = this.ctx;
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = this.t.white; c.fill();
    c.strokeStyle = this.t.line; c.lineWidth = 2; c.stroke();
    if (img && img.naturalWidth) {
      c.save(); c.beginPath(); c.arc(cx, cy, r - 3, 0, Math.PI * 2); c.clip();
      this.image(img, cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6);
      c.restore();
    } else {
      this.text(initials, cx, cy + r * 0.32, r * 0.8, this.t.label, 800, "center");
    }
  }
}

export function makeCanvas(canvas: HTMLCanvasElement, height: number = GRAPHIC.H): CanvasRenderingContext2D {
  canvas.width = GRAPHIC.W * GRAPHIC.SCALE;
  canvas.height = Math.round(height * GRAPHIC.SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.setTransform(GRAPHIC.SCALE, 0, 0, GRAPHIC.SCALE, 0, 0);
  return ctx;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
export function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!imageCache.has(src)) {
    imageCache.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return imageCache.get(src)!;
}

export async function ensureFonts(font: string) {
  if (typeof document === "undefined" || !document.fonts) return;
  await Promise.all([400, 600, 700, 800].map((w) => document.fonts.load(`${w} 24px ${font}`).catch(() => [])));
}

/** The brand's logo, or its name when there is no logo. */
export function brandLogo(brand: Brand): Promise<HTMLImageElement | null> {
  return brand.logo ? loadImage(brand.logo) : Promise.resolve(null);
}

export function headerBand(pen: Pen, brand: Brand, logo: HTMLImageElement | null, height: number, kicker: string, right: string[]) {
  const c = pen.ctx, t = pen.t;
  const g = c.createLinearGradient(0, 0, GRAPHIC.W, height);
  g.addColorStop(0, t.headStart); g.addColorStop(1, t.headEnd);
  c.fillStyle = g; c.fillRect(0, 0, GRAPHIC.W, height);
  pen.rect(56, 44, 210, 92, 16, t.white);
  if (logo && logo.naturalWidth) pen.image(logo, 66, 50, 190, 80);
  else {
    // No logo: the company name, as large as fits in the box, over up to three lines.
    let size = 30, lines = wordLines(pen, brand.company, size, 800, 186);
    while (size > 12 && (lines.length > 3 || lines.length * size * 1.15 > 80 || lines.some((l) => pen.width(l, size, 800) > 186))) {
      size -= 1; lines = wordLines(pen, brand.company, size, 800, 186);
    }
    const top = 90 - ((Math.min(lines.length, 3) - 1) * size * 1.15) / 2 + size * 0.36;
    lines.slice(0, 3).forEach((l, i) => pen.fit(l, 161, top + i * size * 1.15, 186, size, t.label, 800, "center"));
  }
  pen.text(kicker, 1024, 76, 18, t.onHead, 800, "right", 3);
  right.forEach((line, i) => pen.fit(line, 1024, 108 + i * 28, 520, i === 0 ? 24 : 16, i === 0 ? t.onHead : t.onHeadSoft, i === 0 ? 700 : 500, "right"));
}

/** Words packed into lines no wider than maxWidth (a single over-long word keeps its own line). */
function wordLines(pen: Pen, s: string, size: number, weight: number, maxWidth: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const next = cur ? cur + " " + w : w;
    if (cur && pen.width(next, size, weight) > maxWidth) { out.push(cur); cur = w; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** Contact strip at the bottom: company and registration on the left, how to reach them on the right. */
export function footerBand(pen: Pen, y: number, brand: Brand) {
  const c = pen.ctx, t = pen.t, h = pen.h - y;
  c.fillStyle = t.foot; c.fillRect(0, y, GRAPHIC.W, h);
  const mid = y + h / 2;
  const { left, right } = contactLines(brand);
  // The company name gets whatever the contact lines leave, shrinking a little before it is shortened.
  const rightW = Math.max(0, ...right.map((l, i) => Math.min(560, pen.width(l, i === 0 ? 16 : 15, i === 0 ? 600 : 500))));
  const leftW = Math.max(300, 968 - rightW - 40);
  let name = 22;
  while (name > 16 && left[0] && pen.width(left[0], name, 800) > leftW) name -= 1;
  // One line sits on the middle; two lines sit either side of it.
  if (left.length === 2) {
    pen.fit(left[0]!, 56, mid - 4, leftW, name, t.onFoot, 800);
    pen.fit(left[1]!, 56, mid + 22, leftW, 14, t.onFootSoft, 500);
  } else if (left[0]) pen.fit(left[0], 56, mid + 8, leftW, name, t.onFoot, 800);
  if (right.length === 2) {
    pen.fit(right[0]!, 1024, mid - 6, 560, 16, t.onFoot, 600, "right");
    pen.fit(right[1]!, 1024, mid + 20, 560, 15, t.onFootSoft, 500, "right");
  } else if (right[0]) pen.fit(right[0], 1024, mid + 6, 560, 16, t.onFoot, 600, "right");
}

/**
 * The brand's logo as a faint watermark, centred in the body of the graphic
 * (between the header and footer bands). Drawn last with "multiply", so a
 * white logo background vanishes and only its marks show, lightly, over
 * every card, without hiding any text. Off when the brand turns it off or
 * has no logo.
 */
export function logoWatermark(pen: Pen, brand: Brand, logo: HTMLImageElement | null, top: number, bottom: number) {
  if (!logo || !logo.naturalWidth || !brand.watermark) return;
  const c = pen.ctx;
  let w = 760, h = (w * logo.naturalHeight) / logo.naturalWidth;
  // Tall logos: limit the height to the body instead.
  const room = (bottom - top) * 0.8;
  if (h > room) { h = room; w = (h * logo.naturalWidth) / logo.naturalHeight; }
  const x = (GRAPHIC.W - w) / 2, y = top + (bottom - top - h) / 2;
  c.save();
  c.globalCompositeOperation = "multiply";
  c.globalAlpha = 0.07;
  c.drawImage(logo, x, y, w, h);
  c.restore();
}
