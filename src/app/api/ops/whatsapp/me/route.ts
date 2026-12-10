import { requireOpsUser, opsErrorResponse } from "@/modules/whatsapp-ops/auth/opsAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Who am I, as far as the ops dashboard is concerned. The dashboard calls
// this after Supabase sign-in to decide which controls to show; every
// other ops route re-checks on the server regardless of what the UI shows.
export async function GET(req: Request) {
  try {
    const user = await requireOpsUser(req);
    return Response.json(user, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return opsErrorResponse(err);
  }
}
