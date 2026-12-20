import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { channelFrom } from "@/modules/whatsapp-ops/control";
import { noStore, opsRouteError } from "@/modules/whatsapp-ops/http";
import { getRisk } from "@/modules/whatsapp-ops/risk/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The risk checks now, the open and recent alerts, and the automatic protection switch.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json(await getRisk(channelFrom(req)), { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
