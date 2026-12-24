import { prisma } from "@/lib/prisma";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// Bookings the WhatsApp booking desk put on hold, newest first, with the
// issued-ticket details once staff posted the ticket in the group.
export async function GET(req: Request) {
  try {
    await requireStaff(req);
    const jobs = await prisma.bookingJob.findMany({
      where: { createdBy: { startsWith: "booking-desk:" }, status: "SUCCESS", pnr: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        airline: true,
        origin: true,
        destination: true,
        departureDate: true,
        preferredDepartureTime: true,
        title: true,
        firstName: true,
        lastName: true,
        additionalPassengers: true,
        pnr: true,
        totalPayable: true,
        currency: true,
        groupName: true,
        createdBy: true,
        createdAt: true,
        ticketStatus: true,
        issuedAt: true,
        issuedAmount: true,
        issuedPassengers: true,
      },
    });
    const voids = await prisma.deskTicketPicture.findMany({
      where: { jobId: { in: jobs.map((j) => j.id) }, voidedAt: { not: null }, restoredAt: null },
      orderBy: { voidedAt: "asc" },
      select: { jobId: true, voidedAt: true, amount: true, deletedBy: true },
    });
    return Response.json({
      bookings: jobs.map((j) => {
        const others = Array.isArray(j.additionalPassengers) ? (j.additionalPassengers as { firstName?: string; lastName?: string }[]) : [];
        const names = [`${j.firstName} ${j.lastName}`, ...others.map((p) => `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim())].filter(Boolean);
        const voided = voids.filter((v) => v.jobId === j.id);
        return {
          id: j.id,
          voided: j.ticketStatus === "VOIDED",
          voidedTickets: voided.length,
          voidedAt: voided.at(-1)?.voidedAt?.toISOString() ?? null,
          voidedBy: voided.at(-1)?.deletedBy ?? null,
          voidedAmount: voided.length ? voided.reduce((sum, v) => sum + Number(v.amount ?? 0), 0) : null,
          airline: j.airline,
          route: `${j.origin} → ${j.destination}`,
          date: j.departureDate,
          time: j.preferredDepartureTime,
          passengers: names.join(", "),
          pnr: j.pnr,
          holdAmount: j.totalPayable != null ? Number(j.totalPayable) : null,
          currency: j.currency ?? "NGN",
          group: j.groupName,
          staff: j.createdBy?.slice("booking-desk:".length) || null,
          bookedAt: j.createdAt.toISOString(),
          issued: j.ticketStatus === "ISSUED",
          issuedAt: j.issuedAt?.toISOString() ?? null,
          issuedAmount: j.issuedAmount != null ? Number(j.issuedAmount) : null,
          issuedPassengers: j.issuedPassengers,
        };
      }),
    });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
