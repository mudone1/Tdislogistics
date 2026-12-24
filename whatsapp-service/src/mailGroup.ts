import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Airline mails (TDIS, 2026-12-23): "draft reschedule 25 Dec 3pm", "draft
// United suspend", "draft Air Peace disrupted refund" on a ticket (caption or
// reply). The bot posts the subject, the mail, then each address as its own message, so
// staff copy them one by one and send the mail themselves. Only in the mail
// group and the control room: the addresses aren't for customers.

export interface MailDraft {
  missing?: string[];
  subject?: string;
  mail?: string;
  emails?: string[];
}

export interface DraftRequest {
  chatId: string;
  text: string;
  quotedText: string;
  /** The ticket in this message, else in the one it replies to, as a data URL. */
  ticket: () => Promise<string | null>;
}

const SET_GROUP = /^\s*set\s+mail\s+group\s*$/i;
const DRAFT = /^\s*draft\b/i;

export const isSetMailGroup = (text: string) => SET_GROUP.test(text);
export const isDraftRequest = (text: string) => DRAFT.test(text);

// One draft is posted at a time, so two asked for together never mix their addresses.
let posting: Promise<unknown> = Promise.resolve();

export async function answerDraft(
  msg: DraftRequest,
  io: { sendText(chatId: string, text: string): Promise<unknown>; tellControlRoom(text: string): Promise<unknown> },
  api: (input: { text: string; quoted: string; image: string | null }) => Promise<MailDraft>
): Promise<void> {
  try {
    const d = await api({ text: msg.text, quoted: msg.quotedText, image: await msg.ticket() });
    if (!d.mail) {
      const missing = (d.missing ?? []).map((m, i) => `${i + 1}. ${m}`).join("\n");
      await io.sendText(msg.chatId, `I still need:\n\n${missing}\n\nPlease send the draft request again with everything in it.`);
      return;
    }
    // One after the other, so they arrive in order.
    const parts = [...(d.subject ? [d.subject] : []), d.mail, ...(d.emails ?? [])];
    const turn = posting.then(async () => {
      for (const text of parts) await io.sendText(msg.chatId, text);
    });
    posting = turn.catch(() => null);
    await turn;
  } catch (err) {
    // Plain words in the group; the technical reason in the control room.
    const reason = err instanceof Error ? err.message : String(err);
    console.error("[mail-group]", reason);
    await io.sendText(msg.chatId, "⚠️ The draft didn't work just now. Please try again in a moment.").catch(() => null);
    await io.tellControlRoom(`⚠️ *Mail draft problem*\n\n${reason.slice(0, 700)}`).catch(() => null);
  }
}

/** The mail group, saved next to the WhatsApp login; only the admin sets it. */
export function fileMailGroupStore(adminNumber: () => string | null) {
  const file = join(process.env.AUTH_DIR || "auth_info", "mail-group.json");
  let group: string | null | undefined;
  return {
    get(): string | null {
      if (group === undefined) {
        try {
          group = existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { group?: string }).group ?? null) : null;
        } catch (err) {
          console.error("[mail-group] couldn't read the saved group:", err);
          group = null;
        }
      }
      return group;
    },
    set(chatId: string, senderIds: (string | null | undefined)[]): boolean {
      const number = adminNumber();
      const numbers = senderIds.filter((id): id is string => !!id && /@s\.whatsapp\.net$/.test(id)).map((id) => id.split(/[:@]/)[0]);
      if (!number || !numbers.includes(number)) return false;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ group: chatId }));
      group = chatId;
      console.log(`[mail-group] set to ${chatId}`);
      return true;
    },
  };
}

export async function fetchDraft(baseUrl: string, input: { text: string; quoted: string; image: string | null }): Promise<MailDraft> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) throw new Error("CONNECTOR_SERVICE_API_KEY is not set on this service");
  const res = await fetch(`${baseUrl}/api/assistant/mail`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-api-key": key },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(65_000),
  });
  const body = (await res.json().catch(() => null)) as (MailDraft & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(`Mail draft: ${body?.error || `HTTP ${res.status}`}`);
  return body;
}
