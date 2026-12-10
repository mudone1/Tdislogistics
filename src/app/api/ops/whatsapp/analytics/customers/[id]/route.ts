import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { getCustomerDetail } from "@/modules/whatsapp-ops/analytics/queries";
import {
  noStore,
  opsRouteError,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One customer's interaction history in the range.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireOpsUser(req);
    const { id } = await params;
    const detail = await getCustomerDetail(id, rangeFromRequest(req));
    if (!detail)
      return Response.json(
        { error: "Customer not found" },
        { status: 404, headers: noStore },
      );
    return Response.json(detail, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
