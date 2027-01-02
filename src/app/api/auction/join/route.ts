import { AuctionError, auctionErrorResponse, isHttps, joinWithCode } from "@/modules/auction/access";

export const dynamic = "force-dynamic";

// Guessing is hopeless (30^10 codes, a handful live), so this only slows a flood.
const tries = new Map<string, { n: number; until: number }>();

// POST { code } — signs this device in with a code staff sent. Works once.
export async function POST(req: Request) {
  try {
    if (req.headers.get("sec-fetch-site") === "cross-site") throw new AuctionError(403, "Not allowed from another site");
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?";
    const now = Date.now();
    const t = tries.get(ip);
    if (t && t.until > now && t.n >= 20) throw new AuctionError(429, "Too many tries. Wait ten minutes and try again.");
    if (tries.size > 5000) tries.clear();
    tries.set(ip, t && t.until > now ? { ...t, n: t.n + 1 } : { n: 1, until: now + 600_000 });
    const { code } = (await req.json().catch(() => ({}))) as { code?: unknown };
    return Response.json({ ok: true }, { headers: { "set-cookie": await joinWithCode(code, isHttps(req)), "cache-control": "no-store" } });
  } catch (err) {
    return auctionErrorResponse(err);
  }
}
