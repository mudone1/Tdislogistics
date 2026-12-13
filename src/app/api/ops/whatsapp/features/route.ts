import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { setFeature } from "@/modules/whatsapp-ops/control";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Turn one job (Quotes, Booking desk, Documents) on or off for one number.
// Admins only; the bot applies it within ~2 seconds.
export async function POST(req: Request) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const body = (await req.json().catch(() => ({}))) as { channelId?: string; key?: string; on?: boolean };
    if (typeof body.on !== "boolean") return Response.json({ error: "on must be true or false" }, { status: 400, headers: noStore });
    const features = await setFeature(body.channelId ?? "primary", body.key ?? "", body.on, user, clientIp(req));
    return Response.json({ features }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
