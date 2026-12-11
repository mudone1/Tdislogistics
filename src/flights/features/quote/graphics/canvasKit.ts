// Drawing helpers shared by the quotation and comparison graphics.
// Graphics are 1080 × 1350 (Instagram portrait, 4:5), drawn at 2× density.
export const GRAPHIC = { W: 1080, H: 1350, SCALE: 2 } as const;

export const C = {
  night: "#4A7FD9", navy: "#4A7FD9", navyLight: "#6495ED", gold: "#C07C4C", goldLight: "#D9A06B",
  goldPale: "#F4E6D8", page: "#F3F6F8", ink: "#1C232B", grey: "#6B7C89", line: "#E3E9EE", white: "#FFFFFF", mist: "rgba(255,255,255,0.88)",
  // Header band of the downloaded images: cornflower blue, with soft white for secondary text.
  cornflower: "#6495ED", cornflowerDeep: "#4A7FD9", onBlue: "rgba(255,255,255,0.88)",
} as const;

const PLANE = "M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z";

export class Pen {
  constructor(readonly ctx: CanvasRenderingContext2D, readonly font: string) {}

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
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = C.white; c.fill();
    c.strokeStyle = C.line; c.lineWidth = 2; c.stroke();
    if (img && img.naturalWidth) {
      c.save(); c.beginPath(); c.arc(cx, cy, r - 3, 0, Math.PI * 2); c.clip();
      this.image(img, cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6);
      c.restore();
    } else {
      this.text(initials, cx, cy + r * 0.32, r * 0.8, C.navy, 800, "center");
    }
  }
}

export function makeCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  canvas.width = GRAPHIC.W * GRAPHIC.SCALE;
  canvas.height = GRAPHIC.H * GRAPHIC.SCALE;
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

export function headerBand(pen: Pen, logo: HTMLImageElement | null, height: number, kicker: string, right: string[]) {
  const c = pen.ctx;
  const g = c.createLinearGradient(0, 0, GRAPHIC.W, height);
  g.addColorStop(0, C.cornflowerDeep); g.addColorStop(1, C.cornflower);
  c.fillStyle = g; c.fillRect(0, 0, GRAPHIC.W, height);
  pen.rect(56, 44, 210, 92, 16, C.white);
  pen.image(logo, 66, 50, 190, 80);
  pen.text(kicker, 1024, 76, 18, C.white, 800, "right", 3);
  right.forEach((line, i) => pen.text(line, 1024, 108 + i * 28, i === 0 ? 24 : 16, i === 0 ? C.white : C.onBlue, i === 0 ? 700 : 500, "right"));
}

export function footerBand(pen: Pen, y: number, contact: { company: string; rc: string; phone: string; whatsapp: string; email: string; instagram: string }) {
  const c = pen.ctx;
  c.fillStyle = C.night; c.fillRect(0, y, GRAPHIC.W, GRAPHIC.H - y);
  const mid = y + (GRAPHIC.H - y) / 2;
  pen.text(contact.company, 56, mid - 4, 22, C.white, 800);
  pen.text(contact.rc, 56, mid + 22, 14, C.mist, 500);
  pen.text(contact.phone === contact.whatsapp ? `Call or WhatsApp ${contact.phone}` : `Call ${contact.phone}  ·  WhatsApp ${contact.whatsapp}`, 1024, mid - 6, 16, C.white, 600, "right");
  pen.text(`${contact.email}  ·  Instagram ${contact.instagram}`, 1024, mid + 20, 15, C.mist, 500, "right");
}

/**
 * The official TDIS Logistics logo as a faint watermark, centred in the body
 * of the graphic (between the header and footer bands). Drawn last with
 * "multiply", so the logo's white background vanishes and only its marks
 * show, lightly, over every card, without hiding any text.
 */
export function logoWatermark(pen: Pen, logo: HTMLImageElement | null, top: number, bottom: number) {
  if (!logo) return;
  const c = pen.ctx;
  const w = 760, h = (w * logo.naturalHeight) / logo.naturalWidth;
  const x = (GRAPHIC.W - w) / 2, y = top + (bottom - top - h) / 2;
  c.save();
  c.globalCompositeOperation = "multiply";
  c.globalAlpha = 0.07;
  c.drawImage(logo, x, y, w, h);
  c.restore();
}
