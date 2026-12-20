import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { channelFrom } from "@/modules/whatsapp-ops/control";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";
import { setAutoProtect } from "@/modules/whatsapp-ops/risk/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Let the bot pause itself on a serious alert, or not. Admins only, audited.
export async function POST(req: Request) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const body = (await req.json().catch(() => ({}))) as { on?: unknown };
    await setAutoProtect(channelFrom(req), body.on, user, clientIp(req));
    return Response.json({ ok: true }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
