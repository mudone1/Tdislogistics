import { MAIN_APP_URL } from "./config";
import { pdfToPngPages } from "./pdfHandler";
import { deletedMeanwhile, type VoidIo } from "./voidedTickets";

// Issued tickets posted in any chat. While the booking desk has a hold that
// isn't issued yet, whichever chat it was made in, every picture (or PDF) is sent to the website, which reads it and — if it is an issued
// ticket whose PNR the desk booked — records it. Nothing is ever sent to
// the group: this only keeps the record.

function headers(): Record<string, string> | null {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  return key ? { "content-type": "application/json", "x-internal-api-key": key } : null;
}

// "Should this chat's pictures be read?" answers, kept briefly so a burst
// of pictures in one group asks once.
const WATCH_CACHE_MS = 60_000;
const watchCache = new Map<string, { watching: boolean; at: number }>();

export async function chatIsWatched(chatId: string): Promise<boolean> {
  const cached = watchCache.get(chatId);
  if (cached && Date.now() - cached.at < WATCH_CACHE_MS) return cached.watching;
  const h = headers();
  if (!h) return false;
  try {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/issued?chatId=${encodeURIComponent(chatId)}`, {
      headers: h,
      signal: AbortSignal.timeout(15_000),
    });
    const watching = res.ok && !!((await res.json()) as { watching?: boolean }).watching;
    watchCache.set(chatId, { watching, at: Date.now() });
    if (watchCache.size > 500) watchCache.delete(watchCache.keys().next().value!);
    return watching;
  } catch {
    return false;
  }
}

/** A new hold in this chat: watch it straight away rather than after the cache expires. */
export function forgetWatch(chatId: string): void {
  watchCache.delete(chatId);
}

export async function checkIssuedTicket(
  chatId: string,
  messageId: string | null,
  media: { kind: "image" | "pdf"; mimeType: string },
  download: () => Promise<Buffer | null>,
  io?: VoidIo
): Promise<void> {
  // WhatsApp statuses and channels are not chats: never read (TDIS, 2026-12-25).
  if (/@(?:broadcast|newsletter)$/.test(chatId)) return;
  if (!(await chatIsWatched(chatId))) return;
  const h = headers();
  if (!h) return;
  const file = await download();
  if (!file) return;
  let image = file;
  let mime = media.mimeType || "image/jpeg";
  if (media.kind === "pdf") {
    const [first] = await pdfToPngPages(file, 1).catch(() => [] as Buffer[]);
    if (!first) return;
    image = first;
    mime = "image/png";
  }
  try {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/issued`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ image: `data:${mime};base64,${image.toString("base64")}`, messageId, chatId }),
      signal: AbortSignal.timeout(75_000),
    });
    const body = (await res.json().catch(() => null)) as { status?: string; pnr?: string; error?: string; restored?: boolean } | null;
    console.log(`[issued-ticket] ${chatId}: ${body?.status ?? `HTTP ${res.status}`}${body?.pnr ? ` ${body.pnr}` : ""}${body?.error ? ` (${body.error})` : ""}`);
    if (body?.status === "recorded") forgetWatch(chatId);
    if (!io) return;
    if (body?.restored) await io.tell(`♻️ *TICKET BACK TO ISSUED*\n\nPNR *${body.pnr}*\n\nIts picture was posted again, so it is no longer counted as voided.`);
    if (messageId && (body?.status === "recorded" || body?.status === "already")) await deletedMeanwhile(messageId, io);
  } catch (err) {
    console.error(`[issued-ticket] check failed for ${chatId}:`, err);
  }
}
