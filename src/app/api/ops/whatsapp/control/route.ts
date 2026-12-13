import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { changeControlState, channelFrom, getControlStates, type ControlChange } from "@/modules/whatsapp-ops/control";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Current pause state of every scope. Viewers and admins.
export async function GET(req: Request) {
  try {
    await requireOpsUser(req);
    return Response.json({ states: await getControlStates(channelFrom(req)) }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}

// Pause or resume one scope (GLOBAL or a workflow). Admins only; a reason
// and the version the admin was looking at are required. The bot applies
// the change within ~2 seconds.
export async function POST(req: Request) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const body = (await req.json().catch(() => ({}))) as Partial<ControlChange>;
    const state = await changeControlState(body as ControlChange, user, clientIp(req));
    return Response.json({ state }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
