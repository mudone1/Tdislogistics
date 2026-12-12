import { prisma } from "@/lib/prisma";
import { isOwnerAdmin, requireStaff, staffErrorResponse, staffView } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// Admin: PATCH { action: "approve" | "reject" | "make-admin" | "remove-admin" }.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireStaff(req, { admin: true });
    const { id } = await params;
    const { action } = (await req.json().catch(() => ({}))) as { action?: string };
    const account = await prisma.staffAccount.findUnique({ where: { id } });
    if (!account) return Response.json({ error: "No such staff account" }, { status: 404 });
    if (id === admin.id && action !== "approve") return Response.json({ error: "You can't change your own access" }, { status: 400 });
    if (isOwnerAdmin(id) && (action === "reject" || action === "remove-admin")) {
      return Response.json({ error: "The owner account can't be changed here" }, { status: 400 });
    }
    const data =
      action === "approve"
        ? { status: "APPROVED" as const, approvedBy: admin.id, approvedAt: new Date() }
        : action === "reject"
          ? { status: "REJECTED" as const, isAdmin: false }
          : action === "make-admin"
            ? { isAdmin: true, status: "APPROVED" as const }
            : action === "remove-admin"
              ? { isAdmin: false }
              : null;
    if (!data) return Response.json({ error: "Unknown action" }, { status: 400 });
    const updated = await prisma.staffAccount.update({ where: { id }, data });
    console.log(`[staff] ${admin.email} ${action} ${updated.email}`);
    return Response.json({ staff: staffView(updated) });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
