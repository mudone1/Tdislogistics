import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { airlineOfPnr, deskHasOpenBookings, readIssuedTicket, recordIssuedTicket } from "@/modules/booking-desk/issuedTicket";
import { prisma } from "@/lib/prisma";
import { DailyLimitReached } from "@/modules/travel-assistant/ai/aiUsage";
import { payNowOf } from "@/modules/travel-assistant/booking/vars-platform/payNow";
import { keepTicketPicture, refreshAirlineBalance } from "@/modules/booking-desk/voidedTicket";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET ?chatId= — { watching }: should this chat's pictures be read? Yes in
// every chat while any desk hold isn't issued yet: a hold made in one group
// can be ticketed in another.
export async function GET(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // ?pnr= — { airline }: which airline the bot booked this PNR on, if it did.
  const pnr = new URL(req.url).searchParams.get("pnr");
  if (pnr) return Response.json({ airline: await airlineOfPnr(pnr) });
  const chatId = new URL(req.url).searchParams.get("chatId");
  if (!chatId) return Response.json({ error: "chatId is required" }, { status: 400 });
  return Response.json({ watching: await deskHasOpenBookings() });
}

// POST { image: data URL, messageId, chatId } — reads the picture; when it is an issued ticket
// whose PNR the desk booked, records it. Returns { status, pnr? }:
// recorded | already | no_match | not_ticket | limit (today's AI limit). Silent on the WhatsApp side.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // readOnly: just the PNR on the ticket ("open tkt" replying to a ticket picture); nothing recorded.
  const body = (await req.json().catch(() => ({}))) as { image?: string; readOnly?: boolean; messageId?: string; chatId?: string; paidJobId?: string };
  // A ticket the bot bought itself (instant payment): recorded from its own job, no picture read.
  if (body.paidJobId) {
    const job = await prisma.bookingJob.findUnique({ where: { id: body.paidJobId } });
    if (!job?.pnr || job.status !== "SUCCESS" || !payNowOf(job.legs)) return Response.json({ status: "no_match" });
    const others = Array.isArray(job.additionalPassengers) ? (job.additionalPassengers as { firstName: string; lastName: string }[]) : [];
    const recorded = await recordIssuedTicket({ pnr: job.pnr, passengers: [job, ...others].map((p) => `${p.firstName} ${p.lastName}`), amount: job.totalPayable == null ? null : Number(job.totalPayable), currency: job.currency });
    if (recorded.status === "recorded") await refreshAirlineBalance(job.airline);
    return Response.json(recorded);
  }
  if (!body.image?.startsWith("data:image/")) return Response.json({ error: "image (data URL) is required" }, { status: 400 });
  try {
    const ticket = await readIssuedTicket(body.image, { anyStatus: body.readOnly === true });
    if (!ticket) return Response.json({ status: "not_ticket" });
    if (body.readOnly) return Response.json({
        status: "read",
        pnr: ticket.pnr,
        airline: ticket.airline ?? null,
        surnames: ticket.surnames ?? [],
        flights: ticket.flights ?? [],
        amount: ticket.amount,
      });
    const recorded = await recordIssuedTicket(ticket);
    // A new issuance: that airline's balance is read again for the back
    // office Airlines tab, never posted to a group (TDIS, 2026-12-23).
    if (recorded.status === "recorded") {
      const airline = await airlineOfPnr(recorded.pnr);
      if (airline) await refreshAirlineBalance(airline);
    }
    // The picture is remembered, so deleting it later voids the ticket.
    let restored = false;
    if (recorded.status !== "no_match" && body.messageId && body.chatId) {
      restored = await keepTicketPicture({
        jobId: recorded.jobId,
        pnr: ticket.pnr,
        messageId: body.messageId,
        chatId: body.chatId,
        ticketNumbers: ticket.ticketNumbers ?? [],
        passengers: ticket.passengers,
        amount: ticket.amount,
      });
    }
    return Response.json({ ...recorded, restored });
  } catch (err) {
    if (err instanceof DailyLimitReached) return Response.json({ status: "limit" });
    console.error("[booking-desk] issued-ticket read failed:", err);
    return Response.json({ status: "error", error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
