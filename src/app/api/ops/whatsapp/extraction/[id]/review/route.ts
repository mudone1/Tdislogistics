import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { reviewExtraction } from "@/modules/whatsapp-ops/extraction";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Mark an extraction checked: CONFIRMED, CORRECTED (note required) or DISMISSED. Admins only, audited.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as {
      decision?: unknown;
      note?: unknown;
    };
    return Response.json(
      await reviewExtraction(id, body, user, clientIp(req)),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
