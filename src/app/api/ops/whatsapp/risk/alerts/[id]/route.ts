import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";
import { answerAlert } from "@/modules/whatsapp-ops/risk/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Mark an alert as seen, or close it with a note. Admins only, audited.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { id } = await params;
    await answerAlert(id, (await req.json().catch(() => ({}))) as { action?: unknown; note?: unknown }, user, clientIp(req));
    return Response.json({ ok: true }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
