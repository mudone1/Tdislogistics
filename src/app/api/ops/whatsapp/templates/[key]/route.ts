import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import {
  resetTemplate,
  saveTemplate,
} from "@/modules/whatsapp-ops/templates/admin";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Save new wording for one reply. Admins only; audited with before/after.
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { key } = await params;
    const body = (await req.json().catch(() => ({}))) as { text?: unknown };
    return Response.json(
      await saveTemplate(decodeURIComponent(key), body, user, clientIp(req)),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}

// Back to the default wording. Admins only; audited.
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { key } = await params;
    return Response.json(
      await resetTemplate(decodeURIComponent(key), user, clientIp(req)),
      { headers: noStore },
    );
  } catch (err) {
    return opsRouteError(err);
  }
}
