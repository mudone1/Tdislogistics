import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import {
  getGroupAnalytics,
  parseGroupSort,
} from "@/modules/whatsapp-ops/analytics/queries";
import {
  noStore,
  opsRouteError,
  orderFrom,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Groups the bot is in, ranked by activity.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    const q = new URL(req.url).searchParams;
    return Response.json(
      await getGroupAnalytics(
        rangeFromRequest(req),
        parseGroupSort(q.get("sort")),
        orderFrom(q),
      ),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
