import { createHmac, timingSafeEqual } from "node:crypto";
import { bookingDeskAuthorized } from "@/modules/booking-desk/internalAuth";
import { requireStaff, staffErrorResponse } from "./staffAuth";

// Who may call an API address (TDIS, 2026-12-24: the back office's addresses
// answered anyone on the internet). Every route under src/app/api is wrapped
// in guarded(), checks for itself, or is on the public list in
// __tests__/apiGuard.test.ts.
//
//   staff       an approved staff member, signed in
//   admin       a staff admin
//   staffOrBot  signed-in staff, or the WhatsApp bot with its internal key

export type GuardLevel = "staff" | "admin" | "staffOrBot";

/**
 * Until both WhatsApp numbers are seen sending a key the website accepts
 * ("[internal-key] accepted" in their logs), a staffOrBot call without one is
 * let through and logged, so the bot can't be locked out.
 */
export const BOT_KEY_ENFORCED = false;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers take NextRequest or Request, with or without params
type Handler = (req: any, ctx: any) => Promise<Response> | Response;

export function guarded(level: GuardLevel, handler: Handler, opts: { botKeyEnforced?: boolean } = {}) {
  return async (req: Request, ctx: unknown): Promise<Response> => {
    if (!(level === "staffOrBot" && bookingDeskAuthorized(req))) {
      try {
        await requireStaff(req, { admin: level === "admin" });
      } catch (err) {
        if (level !== "staffOrBot" || (opts.botKeyEnforced ?? BOT_KEY_ENFORCED)) return staffErrorResponse(err);
        console.warn(`[api-guard] ${req.method} ${new URL(req.url).pathname}: no staff sign-in or bot key (let through for now)`);
      }
    }
    return handler(req, ctx);
  };
}

// Ticket pictures open in <img> tags and new tabs, which can't send a sign-in,
// so their links carry a signature and stop working after a week. Only
// guarded addresses give the links out.
const PICTURE_LINK_MS = 7 * 86_400_000;

function pictureSignature(jobId: string, expires: number): string | null {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  return key ? createHmac("sha256", key).update(`hold-picture:${jobId}:${expires}`).digest("hex") : null;
}

export function pictureLink(jobId: string, opts: { part?: 2; now?: number } = {}): string {
  const expires = (opts.now ?? Date.now()) + PICTURE_LINK_MS;
  const q = new URLSearchParams({ ...(opts.part ? { part: String(opts.part) } : {}), exp: String(expires), sig: pictureSignature(jobId, expires) ?? "" });
  return `/api/assistant/book-hold/${jobId}/screenshot?${q}`;
}

export function pictureLinkValid(jobId: string, url: string, now = Date.now()): boolean {
  const q = new URL(url).searchParams;
  const expires = Number(q.get("exp"));
  const given = q.get("sig") ?? "";
  const expected = Number.isSafeInteger(expires) && expires > now ? pictureSignature(jobId, expires) : null;
  if (!expected || !/^[0-9a-f]{64}$/.test(given)) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
