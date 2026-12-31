import { generateWAMessage, type WASocket } from "@whiskeysockets/baileys";
import { NoLongerWanted } from "./auctionCountdown";

type Sock = Pick<WASocket, "user" | "waUploadToServer" | "relayMessage">;

/**
 * An animated sticker that must be on time: uploaded first, then sent only if
 * it is still wanted, so a slow upload never puts out a late one. The file
 * goes up exactly as it is.
 */
export async function sendTimedSticker(sock: Sock, jid: string, buffer: Buffer, wanted: () => boolean): Promise<string | null> {
  const message = await generateWAMessage(jid, { sticker: buffer, isAnimated: true, mimetype: "image/webp" }, { userJid: sock.user!.id, upload: sock.waUploadToServer });
  if (!wanted()) throw new NoLongerWanted("the sticker is no longer wanted");
  await sock.relayMessage(jid, message.message!, { messageId: message.key.id! });
  return message.key.id ?? null;
}
