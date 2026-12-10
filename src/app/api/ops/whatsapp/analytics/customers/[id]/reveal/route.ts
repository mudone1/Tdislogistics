import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import { CHANNEL_ID } from "@/modules/whatsapp-ops/control";
import { clientIp, noStore, opsRouteError } from "@/modules/whatsapp-ops/http";
import { decryptPii } from "@/modules/whatsapp-ops/pii";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Shows one customer's full phone number. Admins only, a reason is
// required, and every reveal is written to the audit log.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireOpsUser(req, "ops_admin");
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5 || reason.length > 500) {
      return Response.json(
        { error: "Give a reason (5–500 characters)", code: "REASON_REQUIRED" },
        { status: 400, headers: noStore },
      );
    }
    const p = await prisma.waParticipant.findFirst({
      where: { id, channelId: CHANNEL_ID },
    });
    if (!p)
      return Response.json(
        { error: "Customer not found" },
        { status: 404, headers: noStore },
      );
    const phone = decryptPii(p.phoneEnc);
    if (!phone) {
      return Response.json(
        {
          error: p.phoneEnc
            ? "The full number can't be decrypted with the current OPS_DATA_KEY."
            : "The full number isn't stored for this customer (OPS_DATA_KEY wasn't set when they messaged).",
          code: "NOT_AVAILABLE",
        },
        { status: 409, headers: noStore },
      );
    }
    await prisma.opsAuditLog.create({
      data: {
        actor: user.userId,
        email: user.email,
        action: "PII_REVEAL_PHONE",
        target: p.id,
        detail: { reason, masked: p.phoneMasked },
        ip: clientIp(req),
      },
    });
    return Response.json({ phone }, { headers: noStore });
  } catch (err) {
    return opsRouteError(err);
  }
}
