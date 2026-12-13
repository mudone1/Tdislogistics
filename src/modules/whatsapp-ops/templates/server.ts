import { prisma } from "../../airline-connectors/storage/prismaClient";
import { resolveTemplate } from "./catalog";

// Main-app side of the editable reply templates: the wording for a fixed
// message, using the dashboard's edits when there are any. Edits are cached
// for 30 s per server instance; if the database can't be read the default
// wording is used, so a reply is never blocked by this.
const CHANNEL_ID = process.env.WA_CHANNEL_ID || "primary";
const TTL_MS = 30_000;
let cache: { at: number; overrides: Map<string, string> } | null = null;

async function overrides(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.overrides;
  try {
    const rows = await prisma.waReplyTemplate.findMany({
      where: { channelId: CHANNEL_ID },
      select: { key: true, text: true },
    });
    cache = {
      at: Date.now(),
      overrides: new Map(rows.map((r) => [r.key, r.text])),
    };
  } catch (err) {
    console.warn(
      "[templates] could not load edited templates, using defaults:",
      err instanceof Error ? err.message : err,
    );
    cache = { at: Date.now(), overrides: cache?.overrides ?? new Map() };
  }
  return cache.overrides;
}

export async function replyText(
  key: string,
  vars?: Record<string, string | number | null | undefined>,
): Promise<string> {
  return resolveTemplate(key, await overrides(), vars);
}

/** All edited wording at once, as a plain function (for code that builds a reply in one go). */
export async function editedWording(): Promise<(key: string, vars?: Record<string, string | number | null | undefined>) => string> {
  const map = await overrides();
  return (key, vars) => resolveTemplate(key, map, vars);
}

/** Forget cached edits (after a save in this same instance). */
export function clearTemplateCache(): void {
  cache = null;
}
