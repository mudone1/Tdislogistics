import { guarded } from "@/modules/staff/apiGuard";
import { NextResponse } from "next/server";
import { parseUnknownDocumentImage } from "@/modules/travel-assistant/passport/DocumentParser";
import { idReplyLine } from "@/modules/travel-assistant/passport/idReply";
import { lagosToday } from "@/modules/travel-assistant/deposits/lagosDate";
import { ChatMemoryRepository } from "@/modules/travel-assistant/storage/ChatMemoryRepository";
import { loadSlots } from "@/modules/travel-assistant/ai/ConversationOrchestrator";
import { toSurnameCase, toTitleCase } from "@/modules/travel-assistant/nameFormat";
import { isCustomerPayment, receivingAccount } from "@/modules/travel-assistant/deposits/customerPayment";
import { replyText } from "@/modules/whatsapp-ops/templates/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// Combined ID-card + airline-ticket image endpoint — used by whatsapp-service
// for any incoming image where a ticket check is in play (see
// DocumentParser.ts). The web ChatBubble keeps using /api/assistant/passport
// unchanged (ID-only, untouched by this feature per explicit product
// direction), so this route's contract is free to differ.
async function handlePOST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ error: "Expected multipart/form-data" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A file is required (field name: file)" }, { status: 400 });
  }

  const sessionKey = form.get("sessionKey");
  if (typeof sessionKey !== "string" || !sessionKey.trim()) {
    return NextResponse.json({ error: "sessionKey is required" }, { status: 400 });
  }

  const displayNameRaw = form.get("displayName");
  const displayName = typeof displayNameRaw === "string" && displayNameRaw.trim() ? displayNameRaw : null;
  const isAuthenticated = form.get("isAuthenticated") === "true";
  // Caller-controlled: skip the (extra, costly) ticket vision call entirely
  // when the ticket feature's own gating rules (see whatsapp-service's
  // imageHandler.ts) say it shouldn't run for this image at all.
  const checkTicket = form.get("checkTicket") === "true";
  // Handwritten / typed name lists: only when the caller asks (the search-only
  // bot number), so the main bot is unchanged.
  const checkNote = form.get("checkNote") === "true";
  // Payment slips (TDIS, 2026-12-19): recognised only when the caller asks;
  // the bot decides whether and when to say thank you.
  const checkPayment = form.get("checkPayment") === "true";

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await parseUnknownDocumentImage(buffer, mimeTypeOf(file), { checkTicket, checkNote, checkPayment });

    const session = await ChatMemoryRepository.getOrCreateSession(sessionKey, displayName, isAuthenticated);

    if (result.kind === "NONE") {
      return NextResponse.json({ kind: "NONE" });
    }

    if (result.kind === "PAYMENT") {
      const { payment } = result;
      if (!isCustomerPayment(payment)) return NextResponse.json({ kind: "PAYMENT", customerPayment: false });
      return NextResponse.json({
        kind: "PAYMENT",
        customerPayment: true,
        payment: { amount: payment.amount, bank: receivingAccount(payment)?.bank ?? null, sender: payment.sender, reference: payment.referenceNumber },
      });
    }

    if (result.kind === "ID") {
      const { id } = result;
      if (!id.readable) {
        const reply = await replyText("doc.id_unreadable");
        await ChatMemoryRepository.appendMessage(session.id, "USER", "[ID image uploaded]");
        await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
        return NextResponse.json({ kind: "ID", readable: false, reply });
      }

      const formattedFirstName = id.firstName?.trim() ? toTitleCase(id.firstName) : null;
      const formattedLastName = id.lastName?.trim() ? toSurnameCase(id.lastName) : null;

      const slots = loadSlots(session);
      if (formattedFirstName) slots.passengerFirstName = formattedFirstName;
      if (formattedLastName) slots.passengerLastName = formattedLastName;
      if (id.dateOfBirth) slots.passengerDateOfBirth = id.dateOfBirth;
      await ChatMemoryRepository.updateSlots(session.id, slots);

      const name =
        formattedFirstName && formattedLastName
          ? `${formattedLastName} ${formattedFirstName}`
          : id.fullName ?? "";
      const reply = idReplyLine(name, id.dateOfBirth, lagosToday());
      await ChatMemoryRepository.appendMessage(session.id, "USER", "[ID image uploaded]");
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      // namesSplit / hasDateOfBirth: for the ops dashboard check level only.
      return NextResponse.json({ kind: "ID", readable: true, reply, namesSplit: !!(formattedFirstName && formattedLastName), hasDateOfBirth: !!id.dateOfBirth });
    }

    if (result.kind === "NOTE") {
      const { note } = result;
      const reply = note.readable
        ? note.passengers.map((p) => (p.dateOfBirth ? `${p.name} — ${p.dateOfBirth}` : p.name)).join("\n")
        : await replyText("doc.note_unreadable");
      await ChatMemoryRepository.appendMessage(session.id, "USER", "[handwritten note uploaded]");
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return NextResponse.json({ kind: "NOTE", readable: note.readable, reply, passengers: note.passengers });
    }

    // result.kind === "TICKET"
    const { ticket } = result;
    if (!ticket.readable) {
      const reply = await replyText("doc.ticket_unreadable");
      await ChatMemoryRepository.appendMessage(session.id, "USER", "[ticket image uploaded]");
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return NextResponse.json({ kind: "TICKET", readable: false, reply });
    }

    // Plain, label-free format requested by the team: the PNR on the first
    // line, then one full passenger name per line (a single PNR routinely
    // covers several travelling together). When no PNR was legible, the
    // ticket number takes the top line instead (readable guarantees one of
    // the two exists).
    const reference = ticket.pnr ?? (ticket.ticketNumber ? `Ticket Number: ${ticket.ticketNumber}` : "PNR not found");
    // A booking on hold: the PNR only (TDIS, 2026-12-22).
    const reply = ticket.onHold && ticket.pnr ? ticket.pnr : [reference, ...ticket.passengerNames].join("\n");
    await ChatMemoryRepository.appendMessage(session.id, "USER", "[ticket image uploaded]");
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return NextResponse.json({
      kind: "TICKET",
      readable: true,
      reply,
      passengerNames: ticket.passengerNames,
      pnr: ticket.pnr,
      ticketNumber: ticket.ticketNumber,
    });
  } catch (err) {
    console.error("[assistant/document] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

function mimeTypeOf(file: File): string {
  return file.type || "image/jpeg";
}

export const POST = guarded("staffOrBot", handlePOST);
