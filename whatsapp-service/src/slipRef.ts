import type { WAMessage } from "@whiskeysockets/baileys";

// The message a payment slip came in, kept small enough to save, so the
// confirmation sticker can be sent as a reply to it (TDIS, 2026-12-20).
export interface SlipRef {
  id: string;
  participant: string | null; // who posted it, in a group
  kind: "image" | "document";
  caption: string | null;
  fileName: string | null;
  mimeType: string | null;
  thumbnail: string | null; // base64, for the preview in the reply
}

/** `content`: the message without its wrappers (normalizeMessageContent). */
export function slipRef(m: Pick<WAMessage, "key">, content: WAMessage["message"]): SlipRef | undefined {
  const image = content?.imageMessage;
  const doc = content?.documentMessage;
  const media = image ?? doc;
  if (!m.key.id || !media) return undefined;
  return {
    id: m.key.id,
    participant: m.key.participant ?? null,
    kind: image ? "image" : "document",
    caption: media.caption ?? null,
    fileName: doc?.fileName ?? null,
    mimeType: media.mimetype ?? null,
    thumbnail: media.jpegThumbnail ? Buffer.from(media.jpegThumbnail as Uint8Array).toString("base64") : null,
  };
}

/** The slip as a message to reply to. */
export function quotedSlip(chatId: string, ref: SlipRef): WAMessage {
  const common = {
    mimetype: ref.mimeType ?? undefined,
    caption: ref.caption ?? undefined,
    jpegThumbnail: ref.thumbnail ? Buffer.from(ref.thumbnail, "base64") : undefined,
  };
  return {
    key: { remoteJid: chatId, id: ref.id, fromMe: false, participant: ref.participant ?? undefined },
    message: ref.kind === "image" ? { imageMessage: common } : { documentMessage: { ...common, fileName: ref.fileName ?? undefined, title: ref.fileName ?? undefined } },
  } as WAMessage;
}
