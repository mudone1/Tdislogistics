import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { getOpsStatus } from "@/modules/whatsapp-ops/status";
import { channelFrom } from "@/modules/whatsapp-ops/control";
import { noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Header strip + Emergency Controls data: connection, bot state, pause
// controls, today's counts (Africa/Lagos day), held outbox size, and the
// recent pause/resume history.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json(await getOpsStatus(channelFrom(req)), { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
