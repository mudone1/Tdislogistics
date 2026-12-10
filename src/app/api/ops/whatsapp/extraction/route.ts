import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import {
  getExtractionOverview,
  parseExtractionFilters,
} from "@/modules/whatsapp-ops/extraction";
import {
  noStore,
  opsRouteError,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Document & image extraction: stats, the log and the review queue.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    const q = new URL(req.url).searchParams;
    return Response.json(
      await getExtractionOverview(
        rangeFromRequest(req),
        parseExtractionFilters(q),
      ),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
