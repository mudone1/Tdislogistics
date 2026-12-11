// Uploaded company logos: checked, then redrawn as a PNG no larger than
// MAX_W × MAX_H (keeping its proportions and any transparency), so the
// image is crisp in the logo box at 2× density without storing huge files.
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
    const canvas = document.createElement("canvas");
    canvas.width = size.width; canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: false, error: "Couldn't read that image." };
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, size.width, size.height);
    return { ok: true, dataUrl: canvas.toDataURL("image/png"), ...size };
  } catch {
    return { ok: false, error: "Couldn't read that image. Please try a PNG or JPG." };
  } finally {
    URL.revokeObjectURL(url);
  }
}
