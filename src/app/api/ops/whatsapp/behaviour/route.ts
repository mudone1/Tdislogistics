import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { channelFrom } from "@/modules/whatsapp-ops/control";
import { noStore, opsRouteError } from "@/modules/whatsapp-ops/http";
import { getBehaviour } from "@/modules/whatsapp-ops/risk/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What is normal for each hour of the day, and how the last week compares.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json(await getBehaviour(channelFrom(req)), { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
