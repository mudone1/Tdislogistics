// Saves or shares a rendered graphic as a PNG.
export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the image"))), "image/png")
  );
}

export async function downloadPng(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const blob = await canvasToPng(canvas);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  try {
    return navigator.canShare({ files: [new File([new Blob()], "x.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

/** Returns false if the device can't share files (caller then offers Download). */
export async function sharePng(canvas: HTMLCanvasElement, filename: string, title: string): Promise<boolean> {
  const file = new File([await canvasToPng(canvas)], filename, { type: "image/png" });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file], title });
  } catch {
    /* the visitor closed the share sheet */
  }
  return true;
}

/** Several pages: one file each, a moment apart so browsers keep them all. */
export async function downloadPngs(canvases: HTMLCanvasElement[], filenames: string[]): Promise<void> {
  for (let i = 0; i < canvases.length; i++) {
    await downloadPng(canvases[i]!, filenames[i]!);
    if (i < canvases.length - 1) await new Promise((r) => setTimeout(r, 400));
  }
}

/** Shares every page in one share sheet. Returns false if the device can't share files. */
export async function sharePngs(canvases: HTMLCanvasElement[], filenames: string[], title: string): Promise<boolean> {
  const files = await Promise.all(canvases.map(async (c, i) => new File([await canvasToPng(c)], filenames[i]!, { type: "image/png" })));
  if (!navigator.canShare?.({ files })) return false;
  try {
    await navigator.share({ files, title });
  } catch {
    /* the visitor closed the share sheet */
  }
  return true;
}
