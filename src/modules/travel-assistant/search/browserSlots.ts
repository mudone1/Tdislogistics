import { readFileSync } from "node:fs";

// Queue for browser searches (Enugu Air, United, XeJet, Rano). Every one
// opens a browser tab of ~100-150 MB; with many groups searching at once the
// connector ran into its memory limit (0.99 of 1 GB on 2026-12-10), and a
// crash fails every search in progress. A search now waits for a free slot
// instead, and is refused with a clear "busy" error if none frees up in time.
//
// A slot is free when fewer than BROWSER_SEARCH_SLOTS tabs are open AND the
// container is under BROWSER_SEARCH_MAX_MEMORY of its memory limit.
// 8 since 2026-12-24 (was 4): the connector now uses about 6% of its memory, and
// one quote can need four portals and four ordinary sites.
const MAX_SLOTS = positive(process.env.BROWSER_SEARCH_SLOTS, 8);
const MAX_WAIT_MS = positive(process.env.BROWSER_SEARCH_WAIT_MS, 25_000);
const MAX_MEMORY_SHARE = positive(process.env.BROWSER_SEARCH_MAX_MEMORY, 0.8);
const POLL_MS = 400;

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

let active = 0;
let waiting = 0;

export class BrowserQueueFullError extends Error {
  constructor() {
    super("Too many searches at once right now — try again in a minute");
    this.name = "BrowserQueueFullError";
  }
}

// Container memory (cgroup v2, then v1). null when not in a limited
// container (local runs): the memory check is then skipped.
export function containerMemory(): { usedBytes: number; limitBytes: number } | null {
  const read = (path: string) => {
    try {
      return readFileSync(path, "utf8").trim();
    } catch {
      return null;
    }
  };
  const pairs: [string, string][] = [
    ["/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.max"],
    ["/sys/fs/cgroup/memory/memory.usage_in_bytes", "/sys/fs/cgroup/memory/memory.limit_in_bytes"],
  ];
  for (const [usedPath, limitPath] of pairs) {
    const used = Number(read(usedPath));
    const limit = Number(read(limitPath));
    // "max" or a huge v1 number means no limit.
    if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0 && limit < 2 ** 50) return { usedBytes: used, limitBytes: limit };
  }
  return null;
}

function memoryTight(): boolean {
  const mem = containerMemory();
  return !!mem && mem.usedBytes / mem.limitBytes >= MAX_MEMORY_SHARE;
}

// A slot is never refused on memory alone when no browser search is running
// (the memory is then something else, and waiting would not free it).
const slotFree = () => active < MAX_SLOTS && (active === 0 || !memoryTight());

export async function withBrowserSlot<T>(label: string, run: () => Promise<T>): Promise<T> {
  if (!slotFree()) {
    waiting++;
    const startedAt = Date.now();
    try {
      console.log(`[browser-queue] ${label} waiting (${active} running, ${waiting} waiting)`);
      while (!slotFree()) {
        if (Date.now() - startedAt > MAX_WAIT_MS) {
          console.warn(`[browser-queue] ${label} gave up after ${MAX_WAIT_MS}ms`);
          throw new BrowserQueueFullError();
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    } finally {
      waiting--;
    }
  }
  active++;
  try {
    return await run();
  } finally {
    active--;
  }
}

export function browserQueueStats() {
  return { running: active, waiting, maxSlots: MAX_SLOTS };
}
