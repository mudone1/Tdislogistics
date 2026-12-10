import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { sendDocumentImage } from "./assistantClient";
import type { MessageSender } from "./messageHandler";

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
    sender.recordExtraction?.({ source: "PDF", deliberate, result: null, error: `PDF could not be opened: ${err instanceof Error ? err.message : String(err)}`, replied: deliberate, durationMs: 0 }, msg.hasExplicitCommand);
    if (deliberate) await sender.sendText(msg.chatId, "I couldn't open that PDF — could you send a screenshot of the page instead?");
    return;
  }
  if (pages.length === 0) {
    if (deliberate) await sender.sendText(msg.chatId, "That PDF looks empty — could you send a screenshot of the page instead?");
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
      const result = await sendDocumentImage(sessionKey, msg.senderName, page, "image/png", deliberate, deliberate);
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

  if (replies.length > 0) {
    await sender.sendText(msg.chatId, replies.join("\n\n"));
  } else if (failure) {
    await sender.sendText(msg.chatId, `I couldn't read that PDF just now — mind trying again in a moment? (${failure})`);
  } else if (deliberate) {
    await sender.sendText(msg.chatId, "I couldn't find an ID, a ticket or any passenger names in that PDF.");
  }
}
