import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { sendDocumentImage, type SlipPayment } from "./assistantClient";
import type { MessageSender } from "./messageHandler";
import { replyText } from "./monitoring";

const run = promisify(execFile);

// Startup check, visible in the deploy logs: is the PDF renderer installed?
run("pdftoppm", ["-v"])
  .then(({ stdout, stderr }) => console.log(`[pdf] renderer ready: ${(stderr || stdout).split("\n")[0]}`))
  .catch((err) => console.error("[pdf] pdftoppm missing — PDFs can't be read:", err instanceof Error ? err.message : err));

// Pages read from one PDF. An e-ticket or ID scan is almost always on the
// first page or two; more would just slow the reply down.
export const PDF_MAX_PAGES = 3;

// The vision models take pictures, not PDFs, so each page is rendered to a
// PNG with poppler's pdftoppm (installed in the Docker image).
export async function pdfToPngPages(pdf: Buffer, maxPages = PDF_MAX_PAGES): Promise<Buffer[]> {
  const dir = await mkdtemp(join(tmpdir(), "tdis-pdf-"));
  try {
    const input = join(dir, "in.pdf");
    await writeFile(input, pdf);
    await run("pdftoppm", ["-png", "-r", "150", "-f", "1", "-l", String(maxPages), input, join(dir, "page")], { timeout: 30_000 });
    const pages = (await readdir(dir)).filter((f) => f.startsWith("page") && f.endsWith(".png")).sort();
    return Promise.all(pages.map((f) => readFile(join(dir, f))));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface IncomingPdf {
  chatId: string;
  isGroup: boolean;
  senderName: string | null;
  buffer: Buffer;
  hasExplicitCommand: boolean;
  // Called when the PDF is a customer's payment slip (see paymentSlips.ts).
  onPaymentSlip?: (payment?: SlipPayment) => void;
}

// Same rules as a photo (imageHandler.ts): an ID is read anywhere; a ticket
// or handwritten / typed name list in a private chat, or in a group when
// the PDF's caption is Extract / X / "use this name". Each page is read in
// turn; every page that gives a result is answered (a booking PDF can hold
// one ticket per page).
export async function handleIncomingPdf(msg: IncomingPdf, sender: MessageSender): Promise<void> {
  const sessionKey = `whatsapp:${msg.chatId}`;
  const deliberate = !msg.isGroup || msg.hasExplicitCommand;
  let pages: Buffer[];
  try {
    pages = await pdfToPngPages(msg.buffer);
  } catch (err) {
    console.error(`[whatsapp] PDF render failed for chat ${msg.chatId}:`, err);
    sender.recordExtraction?.({ source: "PDF", deliberate, result: null, error: `PDF could not be opened: ${err instanceof Error ? err.message : String(err)}`, replied: !msg.isGroup, durationMs: 0 }, msg.hasExplicitCommand);
    // A group: only the control room is told. A private chat is asked for a screenshot.
    if (!msg.isGroup) await sender.sendText(msg.chatId, replyText("doc.pdf_open_failed"));
    else if (deliberate) await sender.reportReadFailure?.("PDF", msg.senderName, `the PDF could not be opened: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (pages.length === 0) {
    if (deliberate) await sender.sendText(msg.chatId, replyText("doc.pdf_empty"));
    return;
  }

  await sender.setTyping(msg.chatId);
  const replies: string[] = [];
  let failure: string | null = null;
  // Ops dashboard: one row per page that gave a result or failed; a PDF
  // with nothing on any page gets a single "nothing found" row.
  let recordedAny = false;
  for (const [i, page] of pages.entries()) {
    const startedAt = Date.now();
    try {
      // A ticket only on "X". A payment slip is always the first page.
      const read = await sendDocumentImage(sessionKey, msg.senderName, page, "image/png", msg.hasExplicitCommand, deliberate, i === 0 && !!msg.onPaymentSlip && !msg.hasExplicitCommand);
      if (read.kind === "PAYMENT") {
        sender.markInbound?.("IGNORED", read.customerPayment ? "payment_slip" : "payment_slip_not_from_customer");
        if (read.customerPayment) msg.onPaymentSlip?.(read.payment);
        return;
      }
      const result = { ...read, kind: read.kind };
      const useful = result.kind !== "NONE" && !!result.reply;
      if (useful && !replies.includes(result.reply!)) replies.push(result.reply!);
      if (result.kind !== "NONE") {
        sender.recordExtraction?.({ source: "PDF", deliberate, page: i + 1, result, replied: useful, durationMs: Date.now() - startedAt }, msg.hasExplicitCommand);
        recordedAny = true;
      }
    } catch (err) {
      console.error(`[whatsapp] PDF page extraction failed for chat ${msg.chatId}:`, err);
      failure = err instanceof Error ? err.message : String(err);
      sender.recordExtraction?.({ source: "PDF", deliberate, page: i + 1, result: null, error: failure, replied: false, durationMs: Date.now() - startedAt }, msg.hasExplicitCommand);
      recordedAny = true;
    }
  }
  if (!recordedAny) sender.recordExtraction?.({ source: "PDF", deliberate, result: { kind: "NONE" }, replied: false, durationMs: 0 }, msg.hasExplicitCommand);

  // Told even when other pages were read: the failed page may hold a name.
  if (failure) await sender.reportReadFailure?.("PDF", msg.senderName, failure);
  if (replies.length > 0) {
    await sender.sendText(msg.chatId, replies.join("\n\n"));
  } else if (failure) {
    // Nothing in the chat.
  } else if (deliberate) {
    await sender.sendText(msg.chatId, replyText("doc.pdf_nothing_found"));
  }
}
