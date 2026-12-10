import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { revealExtractionReply } from "@/modules/whatsapp-ops/extraction";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What the bot replied for one extraction (names, PNR). Admins only, reason required, audited.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
    return Response.json(
      await revealExtractionReply(id, body.reason, user, clientIp(req)),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
