import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import {
  getMessagingAnalytics,
  parseKind,
} from "@/modules/whatsapp-ops/analytics/queries";
import {
  noStore,
  opsRouteError,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Message counts, trends and comparisons for a Lagos-time range.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    const q = new URL(req.url).searchParams;
    return Response.json(
      await getMessagingAnalytics(
        rangeFromRequest(req),
        parseKind(q.get("kind")),
      ),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
