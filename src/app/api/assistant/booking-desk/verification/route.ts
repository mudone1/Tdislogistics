import { prisma } from "@/lib/prisma";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { readJobState } from "@/modules/travel-assistant/booking/overland/overlandHelperState";
import { OVERLAND_STATUS, overlandStatus } from "@/modules/travel-assistant/booking/overland/overlandStatus";
import { checkCode, claimVerification, openOf, readVerifications, releaseVerification } from "@/modules/travel-assistant/booking/overland/overlandVerification";

export const dynamic = "force-dynamic";

// POST, from the control room (TDIS, 2026-12-24):
//   { action: "claim" | "release", code, staff: { id, name } } — who handles Overland's security check
//   { action: "status" } — the last 24 hours' Overland bookings
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { action?: string; code?: string; staff?: { id?: string; name?: string } };

  if (body.action === "status") {
    const jobs = await prisma.bookingJob.findMany({
      where: { airline: "OVERLAND", createdAt: { gt: new Date(Date.now() - 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, status: true, origin: true, destination: true, departureDate: true, firstName: true, lastName: true, pnr: true },
    });
    const bookings = await Promise.all(
      jobs.map(async (j) => {
        const live = j.status === "PENDING" || j.status === "RUNNING";
        const check = live ? openOf(await readVerifications(j.id)) : null;
        const status = OVERLAND_STATUS[overlandStatus(j.status, live ? (await readJobState(j.id)).status : undefined, check)];
        return { code: checkCode(j.id), status, handler: check?.assigned?.name ?? null, name: `${j.firstName} ${j.lastName}`, route: `${j.origin} → ${j.destination}`, date: j.departureDate, pnr: j.pnr };
      })
    );
    return Response.json({ bookings });
  }

  const code = body.code?.trim().toUpperCase() ?? "";
  const staff = { id: body.staff?.id?.trim() ?? "", name: body.staff?.name?.trim().slice(0, 60) || "Staff" };
  if ((body.action !== "claim" && body.action !== "release") || !/^OF-[A-Z0-9]{4}$/.test(code) || !staff.id) return Response.json({ error: "action, code and staff are required" }, { status: 400 });
  const running = await prisma.bookingJob.findMany({ where: { airline: "OVERLAND", status: "RUNNING" }, select: { id: true } });
  const job = running.find((j) => checkCode(j.id) === code);
  if (!job) return Response.json({ result: "closed", handler: null });
  const { result, request } = await (body.action === "claim" ? claimVerification : releaseVerification)(job.id, staff);
  return Response.json({ result, handler: request?.assigned?.name ?? null, worker: request?.worker ?? null });
}
