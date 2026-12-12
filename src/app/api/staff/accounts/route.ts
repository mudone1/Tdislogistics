import { prisma } from "@/lib/prisma";
import { requireStaff, staffErrorResponse, staffView } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// Admin: every staff account, waiting ones first.
export async function GET(req: Request) {
  try {
    await requireStaff(req, { admin: true });
    const accounts = await prisma.staffAccount.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }] });
    return Response.json({ staff: accounts.map(staffView) });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
