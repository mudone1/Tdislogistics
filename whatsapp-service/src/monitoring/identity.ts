import { createCipheriv, createHash, randomBytes } from "node:crypto";
import type { ContentType, ConversationKind } from "./types";

// "2348012345678:12@s.whatsapp.net" -> "2348012345678"
export function jidUser(jid: string): string {
  return jid.split("@")[0].split(":")[0];
}

export function conversationKindOf(chatJid: string): ConversationKind {
  return chatJid.endsWith("@g.us") ? "GROUP" : "PERSONAL";
}

// Only @s.whatsapp.net JIDs carry a phone number. @lid JIDs are opaque
// WhatsApp-internal IDs and must not be presented as a phone number.
// WhatsApp increasingly addresses people by a hidden "LID" (…@lid) instead of
// their number; Baileys then passes the phone-number JID alongside it
// (key.senderPn / key.participantPn). First JID that yields a number wins.
export function phoneFrom(...jids: (string | null | undefined)[]): string | null {
  for (const jid of jids) {
    const phone = jid ? phoneOf(jid) : null;
    if (phone) return phone;
  }
  return null;
}

export function phoneOf(jid: string): string | null {
  if (!jid.endsWith("@s.whatsapp.net")) return null;
  const digits = jidUser(jid);
  return /^\d{7,15}$/.test(digits) ? `+${digits}` : null;
}

// "+2348012345678" -> "+23480••••••78". Enough to tell customers apart at a
// glance; not enough to contact them.
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  if (phone.length <= 7) return "•".repeat(phone.length);
  return `${phone.slice(0, 6)}${"•".repeat(phone.length - 8)}${phone.slice(-2)}`;
}

// AES-256-GCM with OPS_DATA_KEY (32 bytes, base64). Without a key the full
// number is simply not stored — only the masked form is.
export function encryptPii(plain: string | null, keyB64: string | undefined): string | null {
  if (!plain || !keyB64) return null;
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function normalisedTextHash(text: string): string {
  const normalised = text.toLowerCase().replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalised).digest("hex");
}

export function bufferHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

// Classifies a Baileys/WhatsApp message content object (already unwrapped
// with normalizeMessageContent) without importing Baileys types.
export function contentTypeOf(content: Record<string, unknown> | null | undefined): ContentType | null {
  if (!content) return null;
  if (content.conversation || content.extendedTextMessage) return "TEXT";
  if (content.imageMessage) return "IMAGE";
  if (content.documentMessage || content.documentWithCaptionMessage) return "DOCUMENT";
  if (content.audioMessage) return "AUDIO";
  if (content.videoMessage) return "VIDEO";
  if (content.stickerMessage) return "STICKER";
  // Protocol, reaction, poll-update, key-distribution etc. are not "messages"
  // a person sent, and are not counted at all.
  if (content.protocolMessage || content.reactionMessage || content.senderKeyDistributionMessage || content.pollUpdateMessage) return null;
  return "OTHER";
}
