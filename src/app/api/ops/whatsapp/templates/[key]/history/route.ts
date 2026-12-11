import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { templateHistory } from "@/modules/whatsapp-ops/templates/admin";
import { noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Past wording of one reply, newest first (from the audit log).
export async function GET(
  req: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  try {
    await requireOpsUser(req);
    const { key } = await params;
    return Response.json(await templateHistory(decodeURIComponent(key)), {
      headers: noStore,
    });
  } catch (err) {
    return opsRouteError(err);
  }
}
