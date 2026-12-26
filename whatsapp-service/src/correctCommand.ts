import { generateWAMessageFromContent, proto, type WASocket } from "@whiskeysockets/baileys";

// "correct 910,998" replying to a message the bot sent: the amount in that
// message is edited, and nothing new is posted in the group (TDIS,
// 2026-12-26). Staff only, since customers are in these groups too, and only
// by the number that sent the message. WhatsApp takes edits for 15 minutes.

export const EDIT_LIMIT_MS = 15 * 60_000;

const COMMAND = /^\s*(?:@\S+\s+)?correct(?:\s+(?:the\s+)?(?:amount|price|total))?(?:\s+to)?\s*[:=]?\s*(?:₦|NGN|N)?\s*(\d{1,3}(?:,\d{3})+|\d{4,})(\.\d{1,2})?\s*\.?\s*$/i;
const AMOUNT = /(?<![\w.,])\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?(?![\d,]*\d)/g;

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The right amount from "correct 910,998", else null. */
export function correctedAmount(text: string, quotedId: string | null | undefined): string | null {
  const m = quotedId ? COMMAND.exec(text) : null;
  return m ? money(Number(m[1]!.replace(/,/g, "") + (m[2] ?? ""))) : null;
}

/** The message with its amount changed; null when it has no amount, or several different ones. */
export function withAmount(text: string, amount: string): string | null {
  const seen = new Set(text.match(AMOUNT) ?? []);
  return seen.size === 1 ? text.replace(AMOUNT, () => amount) : null;
}

export interface CorrectDeps {
  /** When this number's bot sent that message in that chat; null when it didn't. */
  sentAt(chatJid: string, waMessageId: string): Promise<number | null>;
  isStaff(): Promise<boolean>;
  edit(text: string): Promise<void>;
  tellControlRoom(text: string): Promise<unknown>;
  now?: () => number;
}

export type CorrectResult = "corrected" | "not_ours" | "not_staff" | "too_late" | "no_single_amount" | "failed";

export async function correctBotMessage(msg: { chatJid: string; quotedId: string; quotedText: string; amount: string; group: string }, deps: CorrectDeps): Promise<CorrectResult> {
  const tell = (why: string) => deps.tellControlRoom(`⚠️ Amount not corrected to ${msg.amount} in ${msg.group}: ${why}`).catch((err) => console.error("[correct] control room notice failed:", err));
  let sentAt: number | null;
  try {
    sentAt = await deps.sentAt(msg.chatJid, msg.quotedId);
    if (sentAt === null) return "not_ours";
    if (!(await deps.isStaff())) return "not_staff";
  } catch (err) {
    console.error(`[correct] couldn't check ${msg.quotedId} in ${msg.chatJid}:`, err);
    return "failed";
  }
  if ((deps.now ?? Date.now)() - sentAt > EDIT_LIMIT_MS) {
    await tell("the message is more than 15 minutes old, and WhatsApp no longer allows it to be edited. Please reply to it in the group with the right amount.");
    return "too_late";
  }
  const text = withAmount(msg.quotedText, msg.amount);
  if (text === null) {
    await tell("that message doesn't have one clear amount to change.");
    return "no_single_amount";
  }
  try {
    await deps.edit(text);
    return "corrected";
  } catch (err) {
    console.error(`[correct] couldn't edit ${msg.quotedId} in ${msg.chatJid}:`, err);
    await tell("WhatsApp didn't take the edit. Please reply to it in the group with the right amount.");
    return "failed";
  }
}

/** True when one of the sender's ids belongs to a member (ids come as a phone number or a privacy id). */
export function isMember(senderIds: (string | null | undefined)[], participants: { id?: string; jid?: string; lid?: string }[]): boolean {
  const plain = (id: string) => id.replace(/:\d+(?=@)/, "");
  const members = new Set(participants.flatMap((p) => [p.id, p.jid, p.lid]).filter((id): id is string => !!id).map(plain));
  return senderIds.some((id) => !!id && !id.endsWith("@g.us") && members.has(plain(id)));
}

type Sock = Pick<WASocket, "user" | "relayMessage">;

/** Edits a message this number sent: a picture's caption, or a text. Returns the edit's own id. */
export async function editSentMessage(sock: Sock, jid: string, id: string, text: string, isPicture: boolean): Promise<string> {
  // Baileys' own edit only makes text messages; a caption has to stay a picture's.
  const edit = generateWAMessageFromContent(
    jid,
    {
      protocolMessage: {
        key: { remoteJid: jid, fromMe: true, id },
        type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
        editedMessage: isPicture ? { imageMessage: { caption: text } } : { extendedTextMessage: { text } },
        timestampMs: Date.now(),
      },
    },
    { userJid: sock.user!.id }
  );
  await sock.relayMessage(jid, edit.message!, { messageId: edit.key.id!, additionalAttributes: { edit: "1" } });
  return edit.key.id!;
}
