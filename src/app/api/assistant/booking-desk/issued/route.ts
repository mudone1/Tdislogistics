import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import { airlineOfPnr, chatHasOpenDeskBookings, readIssuedTicket, recordIssuedTicket } from "@/modules/booking-desk/issuedTicket";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET ?chatId= — { watching }: does this chat have a desk hold that isn't
// issued yet? The bot asks before sending any picture, so ordinary group
// pictures cost nothing.
export async function GET(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // ?pnr= — { airline }: which airline the bot booked this PNR on, if it did.
  const pnr = new URL(req.url).searchParams.get("pnr");
  if (pnr) return Response.json({ airline: await airlineOfPnr(pnr) });
  const chatId = new URL(req.url).searchParams.get("chatId");
  if (!chatId) return Response.json({ error: "chatId is required" }, { status: 400 });
  return Response.json({ watching: await chatHasOpenDeskBookings(chatId) });
}

// POST { image: data URL } — reads the picture; when it is an issued ticket
// whose PNR the desk booked, records it. Returns { status, pnr? }:
// recorded | already | no_match | not_ticket. Silent on the WhatsApp side.
async function refreshBalanceAfterIssuance(jobId: string): Promise<void> {
  try {
    const job = await prisma.bookingJob.findUnique({ where: { id: jobId }, select: { airline: true } });
    const base = process.env.CONNECTOR_SERVICE_URL;
    if (!job?.airline || !base) return;
    // The connector answers at once and reads the balance on its own time.
    const res = await fetch(`${base}/internal/balance/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-api-key": process.env.CONNECTOR_SERVICE_API_KEY ?? "" },
      body: JSON.stringify({ airline: job.airline }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok && res.status !== 400) console.warn(`[booking-desk] balance refresh for ${job.airline}: HTTP ${res.status}`);
  } catch (err) {
    console.warn("[booking-desk] balance refresh after issuance failed:", err);
  }
}

export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // readOnly: just the PNR on the ticket ("open tkt" replying to a ticket picture); nothing recorded.
  const body = (await req.json().catch(() => ({}))) as { image?: string; readOnly?: boolean };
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
      });
    const recorded = await recordIssuedTicket(ticket);
    // A new issuance: that airline's balance is read again for the back
    // office Airlines tab, never posted to a group (TDIS, 2026-12-23).
    if (recorded.status === "recorded") await refreshBalanceAfterIssuance(recorded.jobId);
    return Response.json(recorded);
  } catch (err) {
    console.error("[booking-desk] issued-ticket read failed:", err);
    return Response.json({ status: "error", error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
