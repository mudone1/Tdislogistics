import { parseIdDocumentImage, parseIdJson, type IdDocumentParseResult } from "./PassportParser";
import { parseTicketImage, parseTicketJson, type TicketParseResult } from "./TicketParser";
import { parseNoteImage, parseNoteJson, type NoteParseResult } from "./NoteParser";
import { parsePaymentReceiptImage, parsePaymentReceiptJson, type PaymentReceiptParseResult } from "../deposits/PaymentReceiptParser";
import { DailyLimitReached } from "../ai/aiUsage";
import { readPictureOnce } from "./pictureOnce";

export type DocumentParseResult =
  | { kind: "ID"; id: IdDocumentParseResult }
  | { kind: "TICKET"; ticket: TicketParseResult }
  | { kind: "NOTE"; note: NoteParseResult }
  | { kind: "PAYMENT"; payment: PaymentReceiptParseResult }
  | { kind: "NONE" };

// Runs the ID check and the ticket check CONCURRENTLY rather than one after
// the other — each is its own independent vision call, so waterfalling them
// (try ID, then only if that fails try ticket) roughly doubles latency on
// every image that isn't an ID. checkTicket lets a caller skip the ticket
// call entirely when it isn't needed (e.g. a group chat image with no
// extract command attached), since that's a real request/cost saving, not
// just a latency one.
//
// allSettled, not all — parseIdDocumentImage/parseTicketImage now correctly
// THROW on a genuine vision-API failure (2026-08-15 fix; see their own
// comments) rather than silently returning "not detected". Promise.all
// would let one side's real failure discard the OTHER side's perfectly
// good, already-succeeded classification — e.g. the ID check hits a
// transient Groq error while the ticket check genuinely succeeds (or vice
// versa). Only propagate an error here when NEITHER check produced a
// usable result, so a real ID/ticket is still reported even if its sibling
// check happened to fail alongside it.
export async function parseUnknownDocumentImage(
  buffer: Buffer,
  mimeType: string,
  opts: { checkTicket: boolean; checkNote?: boolean; checkPayment?: boolean }
): Promise<DocumentParseResult> {
  // An ordinary picture: one request answers every question, and both WhatsApp
  // numbers share the answer (TDIS, 2026-12-30: up to five requests a picture
  // used up the Gemini credit in nine days). "X" still gets the separate reads
  // below, and so does a picture whose shared answer came back unusable.
  if (!opts.checkTicket && (opts.checkNote || opts.checkPayment)) {
    const once = await readPictureOnce(`data:${mimeType};base64,${buffer.toString("base64")}`).catch((err) => {
      if (err instanceof DailyLimitReached) return "limit" as const;
      throw err;
    });
    // Past today's limit: silent here, the control room was told once.
    if (once === "limit") {
      console.log("[document] not read: today's AI picture limit is reached");
      return { kind: "NONE" };
    }
    if (once) {
      const id = parseIdJson(once.id);
      if (id.isIdDocument) return { kind: "ID", id };
      const ticket = parseTicketJson(once.ticket);
      if (ticket.isTicket) return ticket.onHold && ticket.pnr ? { kind: "TICKET", ticket } : { kind: "NONE" };
      const payment = opts.checkPayment ? parsePaymentReceiptJson(once.payment) : null;
      if (payment?.isPaymentReceipt) return { kind: "PAYMENT", payment };
      const note = opts.checkNote ? parseNoteJson(once.note) : null;
      return note?.isNote ? { kind: "NOTE", note } : { kind: "NONE" };
    }
  }

  const [idResult, ticketResult] = await Promise.allSettled([
    parseIdDocumentImage(buffer, mimeType),
    // With name lists on, a ticket is still recognised (so it's never read as a
    // list of names), but only answered when checkTicket says so (TDIS: names
    // from a ticket only on "X", 2026-12-13).
    // Same for payment slips: an e-ticket receipt shows amounts too.
    opts.checkTicket || opts.checkNote || opts.checkPayment
      ? parseTicketImage(buffer, mimeType, { namesEnough: opts.checkTicket })
      : Promise.resolve<TicketParseResult>({ isTicket: false, readable: false, passengerNames: [], pnr: null, ticketNumber: null }),
  ]);

  const id = idResult.status === "fulfilled" ? idResult.value : null;
  const ticket = ticketResult.status === "fulfilled" ? ticketResult.value : null;

  if (id?.isIdDocument) return { kind: "ID", id };
  // A booking on hold: its PNR is given without "X" (TDIS, 2026-12-22).
  if (ticket?.isTicket) return opts.checkTicket || (ticket.onHold && ticket.pnr) ? { kind: "TICKET", ticket } : { kind: "NONE" };

  // Both checks came back with a real (non-throwing) answer, neither found
  // anything — genuinely not an ID or a ticket, stay silent as before.
  if (idResult.status === "fulfilled" && ticketResult.status === "fulfilled") {
    // Handwritten / typed list of names (bot number only, see checkNote):
    // checked only once the image is clearly neither an ID nor a ticket.
    const [payment, note] = await Promise.all([
      // A failed slip check is only logged: nobody asked for it.
      opts.checkPayment
        ? parsePaymentReceiptImage(buffer, mimeType).catch((err) => {
            console.error("[document] payment slip check failed:", err);
            return null;
          })
        : null,
      opts.checkNote ? parseNoteImage(buffer, mimeType, { bookingPages: opts.checkTicket }) : null,
    ]);
    if (payment?.isPaymentReceipt) return { kind: "PAYMENT", payment };
    if (note?.isNote) return { kind: "NOTE", note };
    return { kind: "NONE" };
  }

  // At least one check never even got a real answer — surface the real
  // failure instead of pretending this was a confident "not detected".
  const failure = idResult.status === "rejected" ? idResult.reason : (ticketResult as PromiseRejectedResult).reason;
  throw failure instanceof Error ? failure : new Error(String(failure));
}
