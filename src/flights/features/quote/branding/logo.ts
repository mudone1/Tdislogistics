// Uploaded company logos: checked, then redrawn no larger than MAX_W × MAX_H
// (keeping its proportions and any transparency) as a compact PNG or WebP,
// crisp in the logo box at 2× density and small enough to keep in the browser.
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/svg+xml"] as const;
export const LOGO_ACCEPT = ".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml";
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_W = 760, MAX_H = 320;

export type LogoResult = { ok: true; dataUrl: string; width: number; height: number } | { ok: false; error: string };

export function checkLogoFile(file: { type: string; size: number; name: string }): string | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const typeOk = (LOGO_TYPES as readonly string[]).includes(file.type) || ["png", "jpg", "jpeg", "svg"].includes(ext);
  if (!typeOk) return "Please choose a PNG, JPG or SVG image.";
  if (file.size > MAX_LOGO_BYTES) return "That image is over 5 MB. Please choose a smaller file.";
  if (file.size === 0) return "That file is empty.";
  return null;
}

/** A logo kept in the browser should stay well under this (data: URL characters). */
export const TARGET_LOGO_CHARS = 600_000;

/** The shortest usable image data URL (a browser without WebP returns PNG for it). */
export function smallestDataUrl(urls: string[]): string {
  const ok = urls.filter((u) => /^data:image\/(png|webp|jpeg);base64,/.test(u));
  return ok.reduce((a, b) => (b.length < a.length ? b : a), ok[0] ?? urls[0] ?? "");
}

/** Fits w × h inside maxW × maxH without enlarging. */
export function fitSize(w: number, h: number, maxW = MAX_W, maxH = MAX_H): { width: number; height: number } {
  const k = Math.min(1, maxW / w, maxH / h);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

export async function processLogo(file: File): Promise<LogoResult> {
  const problem = checkLogoFile(file);
  if (problem) return { ok: false, error: problem };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("decode"));
      i.src = url;
    });
    // SVGs without a set size report 0: draw them at the box size.
    let w = img.naturalWidth || 0, h = img.naturalHeight || 0;
    if (!w || !h) { w = MAX_W; h = MAX_H; }
    const svg = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");
    // Vector logos can be drawn larger without blurring.
    const size = svg ? fitSize(w * 4, h * 4) : fitSize(w, h);
    if (size.width < 40 || size.height < 16) return { ok: false, error: "That logo is very small and would look blurry. Please use a larger image." };
    // Smallest of PNG / WebP (both keep transparency); shrink a little at a
    // time only if it is still too big to keep in the browser.
    let { width, height } = size;
    for (let attempt = 0; attempt < 5; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return { ok: false, error: "Couldn't read that image." };
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = smallestDataUrl([canvas.toDataURL("image/png"), canvas.toDataURL("image/webp", 0.92)]);
      if (dataUrl.length <= TARGET_LOGO_CHARS || width * 0.8 < 160) return { ok: true, dataUrl, width, height };
      width = Math.round(width * 0.8); height = Math.round(height * 0.8);
    }
    return { ok: false, error: "That image is too detailed to save. Please try a simpler logo file." };
  } catch {
    return { ok: false, error: "Couldn't read that image. Please try a PNG or JPG." };
  } finally {
    URL.revokeObjectURL(url);
  }
}
