import { prisma } from "@/lib/prisma";

// A deleted ticket picture is a voided ticket (TDIS, 2026-12-24). Every
// issued ticket the bot records keeps its WhatsApp message; when that message
// is deleted for everyone, the ticket leaves the issued figures, goes on the
// voided record, and the airline's balance is read again.

interface Shown {
  ticketNumbers: string[];
  amount: number | null;
  passengers: string | null;
}

/** Two pictures of the same ticket: a shared ticket number, or no number to tell them apart (price airlines). */
export function sameTicket(a: { ticketNumbers: string[] }, b: { ticketNumbers: string[] }): boolean {
  if (!a.ticketNumbers.length || !b.ticketNumbers.length) return true;
  return a.ticketNumbers.some((n) => b.ticketNumbers.includes(n));
}

/** What the pictures still in the chat add up to, each ticket once. Amount is null when one couldn't be read. */
export function issuedFigures(pictures: Shown[]): { amount: number | null; passengers: string | null } {
  const tickets: Shown[] = [];
  for (const p of pictures) {
    const i = tickets.findIndex((t) => sameTicket(t, p));
    if (i < 0) tickets.push(p);
    else if (tickets[i]!.amount == null && p.amount != null) tickets[i] = p;
  }
  const amount = tickets.length && tickets.every((t) => t.amount != null) ? Math.round(tickets.reduce((s, t) => s + t.amount!, 0) * 100) / 100 : null;
  return { amount, passengers: Array.from(new Set(tickets.map((t) => t.passengers).filter(Boolean))).join(", ") || null };
}

const shown = (p: { ticketNumbers: string[]; amount: unknown; passengers: string | null }): Shown => ({
  ticketNumbers: p.ticketNumbers,
  amount: p.amount == null ? null : Number(p.amount),
  passengers: p.passengers,
});

/** Keeps the picture of a recorded ticket. Returns true when this ticket had been voided and is now back. */
export async function keepTicketPicture(input: {
  jobId: string;
  pnr: string;
  messageId: string;
  chatId: string;
  ticketNumbers: string[];
  passengers: string[];
  amount: number | null;
}): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const job = await tx.bookingJob.findUnique({ where: { id: input.jobId }, select: { airline: true, issuedAmount: true, issuedPassengers: true } });
    if (!job) return false;
    if (await tx.deskTicketPicture.findUnique({ where: { messageId: input.messageId }, select: { id: true } })) return false;
    await tx.deskTicketPicture.create({
      data: {
        jobId: input.jobId,
        messageId: input.messageId,
        chatJid: input.chatId,
        pnr: input.pnr,
        airline: job.airline,
        ticketNumbers: input.ticketNumbers,
        passengers: input.passengers.join(", ") || null,
        amount: input.amount,
      },
    });
    const all = await tx.deskTicketPicture.findMany({ where: { jobId: input.jobId }, orderBy: { postedAt: "asc" } });
    const back = all.filter((p) => p.voidedAt && !p.restoredAt && sameTicket(p, input)).map((p) => p.id);
    if (back.length) await tx.deskTicketPicture.updateMany({ where: { id: { in: back } }, data: { restoredAt: new Date() } });
    const now = issuedFigures(all.filter((p) => !p.deletedAt).map(shown));
    await tx.bookingJob.update({
      where: { id: input.jobId },
      data: { issuedAmount: now.amount ?? job.issuedAmount, issuedPassengers: now.passengers ?? job.issuedPassengers },
    });
    return back.length > 0;
  });
}

export type VoidResult =
  | { status: "not_ticket" }
  | { status: "still_posted"; pnr: string }
  | {
      status: "voided";
      pnr: string;
      airline: string;
      group: string | null;
      passengers: string | null;
      ticketNumbers: string[];
      amount: number | null;
      deletedBy: string | null;
      balance: { amount: number; readAt: string | null } | null;
    };

/** The picture was deleted from the chat. The ticket is voided unless another picture of it is still there. */
export async function voidDeletedPicture(messageId: string, deletedByJid: string | null): Promise<VoidResult> {
  const picture = await prisma.deskTicketPicture.findUnique({ where: { messageId } });
  if (!picture || picture.deletedAt) return { status: "not_ticket" };
  const by = deletedByJid ? (await prisma.waParticipant.findFirst({ where: { jid: deletedByJid }, select: { displayName: true } }))?.displayName ?? null : null;

  const voided = await prisma.$transaction(async (tx) => {
    const now = new Date();
    // WhatsApp can deliver one deletion twice: only the first counts.
    const first = await tx.deskTicketPicture.updateMany({ where: { id: picture.id, deletedAt: null }, data: { deletedAt: now, deletedBy: by } });
    if (first.count === 0) return null;
    const left = await tx.deskTicketPicture.findMany({ where: { jobId: picture.jobId, deletedAt: null }, orderBy: { postedAt: "asc" } });
    if (left.some((p) => sameTicket(p, picture))) return false;
    await tx.deskTicketPicture.update({ where: { id: picture.id }, data: { voidedAt: now } });
    if (left.length) {
      const still = issuedFigures(left.map(shown));
      await tx.bookingJob.update({ where: { id: picture.jobId }, data: { issuedAmount: still.amount, issuedPassengers: still.passengers } });
    } else {
      await tx.bookingJob.update({ where: { id: picture.jobId }, data: { ticketStatus: "VOIDED" } });
    }
    return true;
  });
  if (voided === null) return { status: "not_ticket" };
  if (!voided) return { status: "still_posted", pnr: picture.pnr };

  // Only details for the notice: the void is saved, so a failed read here must not lose the notice.
  const [job, wallet] = await Promise.all([
    prisma.bookingJob.findUnique({ where: { id: picture.jobId }, select: { groupName: true } }).catch(() => null),
    prisma.airlineWallet.findUnique({ where: { airline: picture.airline }, select: { currentBalance: true, lastSuccessfulSync: true } }).catch(() => null),
  ]);
  return {
    status: "voided",
    pnr: picture.pnr,
    airline: picture.airline,
    group: job?.groupName ?? null,
    passengers: picture.passengers,
    ticketNumbers: picture.ticketNumbers,
    amount: picture.amount == null ? null : Number(picture.amount),
    deletedBy: by,
    balance: wallet?.lastSuccessfulSync ? { amount: Number(wallet.currentBalance), readAt: wallet.lastSuccessfulSync.toISOString() } : null,
  };
}

/** The airline's balance once it has been read after `since`; null until then. */
export async function balanceReadSince(airline: string, since: Date): Promise<number | null> {
  const w = await prisma.airlineWallet.findFirst({ where: { airline: airline as never, lastSuccessfulSync: { gt: since } }, select: { currentBalance: true } });
  return w ? Number(w.currentBalance) : null;
}

/** Asks the connector to read the airline's balance again. False when it can't (no reader for it, or not reachable). */
export async function refreshAirlineBalance(airline: string): Promise<boolean> {
  const base = process.env.CONNECTOR_SERVICE_URL;
  if (!base) return false;
  try {
    // The connector answers at once and reads the balance on its own time.
    const res = await fetch(`${base}/internal/balance/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-api-key": process.env.CONNECTOR_SERVICE_API_KEY ?? "" },
      body: JSON.stringify({ airline }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok && res.status !== 400) console.warn(`[booking-desk] balance refresh for ${airline}: HTTP ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`[booking-desk] balance refresh for ${airline} failed:`, err);
    return false;
  }
}
