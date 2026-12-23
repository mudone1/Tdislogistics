import { sendDocumentImage, type SlipPayment } from "./assistantClient";
import { setLastImage } from "./lastImageCache";
import { handleDepositScreenshot } from "./depositTracking";
import type { MessageSender } from "./messageHandler";
import { isPaused } from "./monitoring";

// Matches a whole message/caption that IS the command — not just contains
// it somewhere — so an unrelated sentence that happens to include the word
// "extract" doesn't accidentally trigger this. "X" is intentionally
// single-letter and exact-match only, per spec's own examples. The `i` flag
// already makes this case-insensitive (X/x both match) — the trailing
// punctuation strip below handles the real-world miss: a phone keyboard's
// auto-capitalize+auto-punctuate can turn a standalone "X" into "X." since
// it looks like a sentence, which a bare `$` anchor would reject.
const EXTRACT_COMMAND_PATTERN = /^(extract|x|use this name)$/i;

export function isExtractCommand(text: string): boolean {
  return EXTRACT_COMMAND_PATTERN.test(text.trim().replace(/[.!?]+$/, ""));
}

export interface IncomingImage {
  chatId: string; // group JID (ends @g.us) or individual JID (ends @s.whatsapp.net)
  isGroup: boolean;
  senderName: string | null;
  buffer: Buffer;
  mimeType: string;
  // true when this image itself is "commanded" — a caption of
  // Extract/X/"use this name" attached directly to the image. Combined with
  // isGroup below to decide whether the (extra) ticket vision call runs.
  hasExplicitCommand: boolean;
  // This image's own WhatsApp message ID — needed by deposit-tracking to
  // key the pending-screenshot cache, so a later "credited" reply-to can
  // be matched back to this exact image (see depositTracking.ts).
  messageId: string | null;
  // Search-only bot number: ID/ticket extraction only, no deposit tracking.
  skipDepositTracking?: boolean;
  // Search-only bot number: also read handwritten / typed name lists (same
  // gating as tickets: private chat, or a group with Extract/X).
  checkNote?: boolean;
  // Called when the image is a customer's payment slip (see paymentSlips.ts).
  onPaymentSlip?: (payment?: SlipPayment) => void;
  // Ops dashboard: how the image arrived (default PHOTO).
  source?: "PHOTO" | "FILE_IMAGE";
}

// Unlike text messages, an image gets no mention gate in groups — an ID
// photo needs no command on either surface, per spec. Accepts any official
// photo ID (passport, National ID, driver's license, voter's card, ...),
// not just passports. Ticket screenshots (see TicketParser.ts) are gated
// differently: auto-detected in a private chat, but only checked in a
// group when this image (or a follow-up message referencing it — see
// whatsapp.ts) carries an explicit Extract/X/"use this name" command,
// so the bot doesn't comment on every ticket screenshot shared in a group.
// A non-ID, non-ticket image gets no reply at all — silent, not "that
// doesn't look like an ID", so a group chat full of unrelated photos
// doesn't get commented on by the bot every time.
export async function handleIncomingImage(msg: IncomingImage, sender: MessageSender): Promise<void> {
  const sessionKey = `whatsapp:${msg.chatId}`;
  setLastImage(msg.chatId, msg.buffer, msg.mimeType);

  // Names from a ticket or booking screenshot only on "X" (TDIS, 2026-12-13);
  // ID cards and handwritten / typed name lists are read without it.
  const checkTicket = msg.hasExplicitCommand;

  // Deposit-tracking's own vision check, independent of the ID/ticket
  // check below — runs for any GROUP image (private chats never track
  // deposits; this is inherently a team workflow) with a real message ID
  // to key its pending-cache entry against. Deliberately not awaited
  // alongside the ID/ticket call below via Promise.all: a payment-receipt
  // match and an ID/ticket match are mutually exclusive by the vision
  // prompts' own design (see PaymentReceiptParser.ts), so there's no
  // real race to coordinate, and keeping this as its own try/catch means
  // a failure here can never suppress the ID/ticket reply or vice versa.
  if (msg.isGroup && msg.messageId && !msg.skipDepositTracking && !isPaused("DEPOSIT")) {
    handleDepositScreenshot(msg.chatId, msg.messageId, msg.buffer, msg.mimeType)
      .then((reply) => {
        if (reply) return sender.sendText(msg.chatId, reply, { workflow: "DEPOSIT" });
      })
      .catch((err) => console.error(`[whatsapp] deposit screenshot check failed for chat ${msg.chatId}:`, err));
  }

  // Document reading paused: the image stays on record as DEFERRED.
  if (isPaused("OCR")) {
    sender.markInbound?.("DEFERRED", "paused_ocr");
    return;
  }

  const startedAt = Date.now();
  const source = msg.source ?? "PHOTO";
  try {
    const read = await sendDocumentImage(sessionKey, msg.senderName, msg.buffer, msg.mimeType, checkTicket, !!msg.checkNote, !!msg.onPaymentSlip && !msg.hasExplicitCommand);
    if (read.kind === "PAYMENT") {
      sender.markInbound?.("IGNORED", read.customerPayment ? "payment_slip" : "payment_slip_not_from_customer");
      if (read.customerPayment) msg.onPaymentSlip?.(read.payment);
      return;
    }
    const result = { ...read, kind: read.kind };
    const willReply = result.kind !== "NONE" && !!result.reply;
    // Recorded before the reply goes out, so a failed send can't lose it;
    // "replied" means the bot produced a reply for the customer.
    sender.recordExtraction?.({ source, deliberate: checkTicket, result, replied: willReply, durationMs: Date.now() - startedAt }, msg.hasExplicitCommand);
    if (willReply) {
      await sender.sendText(msg.chatId, result.reply!);
    } else if (msg.hasExplicitCommand) {
      // X with nothing found: silent again (TDIS, 2026-12-22; the "couldn't
      // find any passenger names" reply was unwanted).
      sender.markInbound?.("IGNORED", "x_nothing_found");
    } else if (!msg.isGroup || !msg.messageId) {
      // Not an ID or ticket (group images may still be answered by the
      // deposit check above, so only private chats are marked here).
      sender.markInbound?.("IGNORED", "not_a_travel_document");
    }
  } catch (err) {
    console.error(`[whatsapp] document extraction failed for chat ${msg.chatId}:`, err);
    const reason = err instanceof Error ? err.message : String(err);
    sender.recordExtraction?.({ source, deliberate: checkTicket, result: null, error: reason, replied: false, durationMs: Date.now() - startedAt }, msg.hasExplicitCommand);
    sender.markInbound?.("FAILED", "extraction_error", reason);
    // Nothing in the chat, with or without X.
    await sender.reportReadFailure?.("picture", msg.senderName, reason);
  }
}
