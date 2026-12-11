import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { listTemplates } from "@/modules/whatsapp-ops/templates/admin";
import { noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every editable bot reply, with its current wording and default.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json(await listTemplates(), { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
