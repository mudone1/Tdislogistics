import type { Browser } from "playwright";

/**
 * One browser shared by every search, opened again if it closes. Searches that
 * arrive while it is still opening wait for that same one: each used to open
 * its own, and right after a restart six opening together took 46s, so Enugu,
 * United, XeJet and Rano all missed the quote (TDIS, 2026-12-24).
 */
export function oneBrowser(launch: () => Promise<Browser>): () => Promise<Browser> {
  let current: Promise<Browser> | null = null;
  return async () => {
    const seen = current;
    if (seen) {
      const open = await seen.catch(() => null);
      if (open?.isConnected()) return open;
      if (current === seen) current = null; // closed or never opened; the first to notice opens the next
    }
    return (current ??= launch());
  };
}

/** Opens the browser and one empty page, so the first search finds it ready. */
export async function warm(get: () => Promise<Browser>): Promise<void> {
  const page = await (await get()).newPage();
  await page.close();
}
