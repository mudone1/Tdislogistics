import { randomBytes } from "node:crypto";
import { generateWAMessage, generateWAMessageFromContent, proto, type WASocket } from "@whiskeysockets/baileys";

type Sock = Pick<WASocket, "user" | "waUploadToServer" | "relayMessage" | "sendMessage">;

/**
 * Pictures sent together, as when several are selected in WhatsApp: one album,
 * the caption on the first (TDIS, 2026-12-24). Every picture is uploaded before
 * anything is sent. It throws only while the group has seen no picture, so
 * the caller can send them the old way without repeating one.
 */
export async function sendAlbum(sock: Sock, jid: string, images: Buffer[], caption?: string): Promise<string | null> {
  const userJid = sock.user!.id;
  const pictures = await Promise.all(
    images.map((image, i) => generateWAMessage(jid, { image, ...(i === 0 && caption ? { caption } : {}) }, { userJid, upload: sock.waUploadToServer }))
  );
  const album = generateWAMessageFromContent(
    jid,
    { messageContextInfo: { messageSecret: randomBytes(32) }, albumMessage: { expectedImageCount: images.length, expectedVideoCount: 0 } },
    { userJid }
  );
  await sock.relayMessage(jid, album.message!, { messageId: album.key.id! });
  for (const [i, picture] of pictures.entries()) {
    picture.message!.messageContextInfo = {
      messageSecret: randomBytes(32),
      messageAssociation: { associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM, parentMessageKey: album.key },
    };
    try {
      await sock.relayMessage(jid, picture.message!, { messageId: picture.key.id! });
    } catch (err) {
      if (i === 0) throw err;
      console.error("[whatsapp] an album picture failed, sending it alone:", err);
      await sock.sendMessage(jid, { image: images[i] }).catch((e) => console.error("[whatsapp] ... and alone too:", e));
    }
  }
  return pictures[0].key.id ?? null;
}
