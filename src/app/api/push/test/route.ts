import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";
import { sendPushAlert } from "@/modules/push/pushAlerts";

export const dynamic = "force-dynamic";

// POST — a test push to the signed-in staff member's own phones/computers
// (TDIS, 2026-12-23). { sent }: how many devices it went to.
export async function POST(req: Request) {
  try {
    const staff = await requireStaff(req);
    const mine = await prisma.pushSubscription.count({ where: { staffId: staff.id } });
    if (!mine) return Response.json({ sent: 0, error: "This phone isn't signed up yet: allow notifications first." });
    const sent = await sendPushAlert(
      { title: "TDIS test", body: `Push alerts are working, ${staff.firstName}.`, tag: "test" },
      { staffId: staff.id }
    );
    return Response.json({ sent });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
