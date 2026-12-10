import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import {
  getCustomerRankings,
  parseCustomerSort,
  parseKind,
} from "@/modules/whatsapp-ops/analytics/queries";
import {
  noStore,
  opsRouteError,
  orderFrom,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Customers ranked by activity. Phone numbers are masked.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    const q = new URL(req.url).searchParams;
    const limit = Math.min(500, Math.max(1, Number(q.get("limit")) || 100));
    const data = await getCustomerRankings(
      rangeFromRequest(req),
      parseKind(q.get("kind")),
      parseCustomerSort(q.get("sort")),
      orderFrom(q),
      limit,
    );
    return Response.json(data, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
