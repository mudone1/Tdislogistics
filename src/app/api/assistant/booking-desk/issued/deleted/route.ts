import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { balanceReadSince, refreshAirlineBalance, voidDeletedPicture } from "@/modules/booking-desk/voidedTicket";
import { sendPushAlert } from "@/modules/push/pushAlerts";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { messageId, by } — a WhatsApp message was deleted for everyone. When
// it was an issued ticket's picture, the ticket is voided, the airline's
// balance is read again and the back office gets an alert.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { messageId?: string; by?: string | null };
  if (!body.messageId) return Response.json({ error: "messageId is required" }, { status: 400 });
  try {
    const since = new Date().toISOString();
    const result = await voidDeletedPicture(body.messageId, body.by ?? null);
    if (result.status !== "voided") return Response.json(result);
    const [reading] = await Promise.all([
      refreshAirlineBalance(result.airline),
      sendPushAlert({
        title: "Ticket voided",
        body: `${result.pnr}${result.passengers ? `, ${result.passengers}` : ""}${result.amount != null ? `, ₦${result.amount.toLocaleString("en-US")}` : ""}`,
        tag: `void-${body.messageId}`,
      }).catch((err) => console.warn("[push] void alert failed:", err)),
    ]);
    return Response.json({ ...result, since, reading });
  } catch (err) {
    console.error("[booking-desk] voiding a deleted ticket failed:", err);
    return Response.json({ status: "error" }, { status: 502 });
  }
}

// GET ?airline=&since= — { balance }: the balance read after that moment, or null.
export async function GET(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const q = new URL(req.url).searchParams;
  const since = new Date(q.get("since") ?? "");
  const airline = q.get("airline");
  if (!airline || Number.isNaN(since.getTime())) return Response.json({ error: "airline and since are required" }, { status: 400 });
  return Response.json({ balance: await balanceReadSince(airline, since) });
}
