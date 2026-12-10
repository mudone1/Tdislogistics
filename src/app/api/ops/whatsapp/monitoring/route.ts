import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { getMonitoring } from "@/modules/whatsapp-ops/analytics/queries";
import {
  noStore,
  opsRouteError,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bot process heartbeat, connection uptime, disconnect reasons, delivery health.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json(await getMonitoring(rangeFromRequest(req)), {
      headers: noStore,
    });
  } catch (err) {
    return opsRouteError(err);
  }
}
