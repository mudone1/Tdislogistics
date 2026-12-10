import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  normalizeMessageContent,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import P from "pino";
import { handleIncomingMessage, type IncomingMessage } from "./messageHandler";
import { handleIncomingImage, isExtractCommand } from "./imageHandler";
import { handleIncomingPdf } from "./pdfHandler";
import { isAlertsOnCommand, registerAlertChat, saveAdminChatIfNew, startOpsAlerts } from "./opsAlerts";

// The live connection's send, for alerts that outlive one socket (it is
// replaced on every reconnect).
let liveSendText: ((chatId: string, text: string) => Promise<void>) | null = null;
import { getLastImage } from "./lastImageCache";
import { isPaymentTagReply, handlePaymentTagReply } from "./depositTracking";
import { isBalanceUpdateMessage, handleBalanceUpdateMessage } from "./balanceUpdateTracking";
import { startDepositScheduler } from "./depositScheduler";
import { BOT_MENTION_TRIGGER, SEARCH_ONLY_MODE } from "./config";
import { handleSearchOnlyMessage } from "./searchOnly";

// "2348012345678:12@s.whatsapp.net" / "123456789@lid" -> "2348012345678" / "123456789"
function jidUser(jid: string): string {
  return jid.split("@")[0].split(":")[0];
}

// When someone mentions the bot with WhatsApp's own @-picker (tap @, pick
// the bot), the text holds "@<bot's number>" — not the literal "@tdisbot"
// the group mention gate looks for — and the bot would ignore it. If the
// message's structured mentions include the bot's own number or LID,
// replace that "@<number>" with the trigger so it's handled exactly like
// a typed "@tdisbot".
function normalizeNativeBotMention(
  text: string,
  mentionedJids: string[] | null | undefined,
  botUser: { id?: string | null; lid?: string | null } | null | undefined
): string {
  if (!mentionedJids?.length || !botUser) return text;
  const botIds = [botUser.id, botUser.lid].filter((j): j is string => !!j).map(jidUser);
  const mentionedBot = mentionedJids.some((j) => botIds.includes(jidUser(j)));
  if (!mentionedBot) return text;
  let cleaned = text;
  for (const id of botIds) cleaned = cleaned.replace(new RegExp(`@${id}\\b`, "g"), "");
  return `${BOT_MENTION_TRIGGER} ${cleaned.trim()}`;
}

// Persisted WhatsApp session credentials — see README for why this must
// survive restarts. Configurable so a Railway (or similar) deployment can
// point it at a mounted volume instead of the container's ephemeral
// filesystem, which gets wiped on every redeploy.
const AUTH_DIR = process.env.AUTH_DIR || "auth_info";
let schedulerStarted = false;

// The latest pending QR string, if any — read by the /qr HTTP route (see
// index.ts) so it can be rendered as a real scannable image. ASCII-art QR
// codes in a web-based log viewer (rather than a real terminal) often
// distort under line-wrapping/font-aspect-ratio and become unscannable,
// which is exactly what happened trying to pair this on Railway.
let latestQR: string | null = null;
let connectionStatus: "connecting" | "open" | "closed" = "connecting";

export function getQRState(): { qr: string | null; status: typeof connectionStatus } {
  return { qr: latestQR, status: connectionStatus };
}

// See the messages.upsert dedup check below — bounded so this never grows
// unbounded over a long-running process; a redelivery only ever needs to
// be caught within a recent window, not remembered forever.
const recentMessageIds = new Set<string>();
const RECENT_MESSAGE_IDS_MAX = 500;

// Wraps Baileys (an unofficial WhatsApp Web protocol client — see the
// service README for why this is used instead of Meta's official Cloud
// API, which doesn't support a bot participating in group chats).
// Reconnects automatically on any disconnect except an explicit logout
// (scanning a new QR code is only needed after a real logout).
// The WhatsApp Web version the bot announces. Read from web.whatsapp.com
// itself: the version list in Baileys' GitHub repo fell below WhatsApp's
// cutoff on 2026-12-05 and every connect was refused with statusCode=405.
async function currentWaWebVersion(): Promise<[number, number, number]> {
  const web = await fetchLatestWaWebVersion({});
  if (web.isLatest) {
    console.log(`[whatsapp] using WhatsApp Web version ${web.version.join(".")}`);
    return web.version as [number, number, number];
  }
  const fallback = await fetchLatestBaileysVersion();
  console.warn(`[whatsapp] couldn't read web.whatsapp.com version, using Baileys' ${fallback.version.join(".")}`);
  return fallback.version as [number, number, number];
}

// Reconnects wait a little, growing to a minute, instead of retrying several
// times a second (which is what happened during the 405 outage).
let reconnectDelayMs = 2_000;
let reconnectTimer: NodeJS.Timeout | null = null;
function scheduleReconnect(): void {
  if (reconnectTimer) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 60_000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWhatsApp().catch((err) => {
      console.error("[whatsapp] reconnect failed:", err);
      scheduleReconnect();
    });
  }, delay);
}

export async function connectWhatsApp(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const version = await currentWaWebVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: P({ level: "silent" }) as never, // Baileys' logger type is a structural subset of pino's; silent is all we need
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      latestQR = qr;
      connectionStatus = "connecting";
      console.log("\nScan this QR code with WhatsApp (Settings -> Linked Devices -> Link a Device):\n");
      console.log("Or, more reliably, open this service's /qr HTTP endpoint in a browser.\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "close") {
      connectionStatus = "closed";
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      console.log(`[whatsapp] connection closed (statusCode=${statusCode}) — ${loggedOut ? "logged out, not reconnecting" : "reconnecting"}`);
      if (!loggedOut) scheduleReconnect();
    } else if (connection === "open") {
      latestQR = null;
      reconnectDelayMs = 2_000;
      connectionStatus = "open";
      console.log("[whatsapp] connected");
      // A phone-number chat is looked up first: WhatsApp answered a raw
      // number with "bad-request" (2026-12-10, first alert).
      liveSendText = async (chatId, text) => {
        let target = chatId;
        if (chatId.endsWith("@s.whatsapp.net")) {
          const number = chatId.split("@")[0];
          const own = (sock.user?.id ?? "").split(/[:@]/)[0];
          if (own && own === number) console.warn("[ops-alerts] the alert number is the bot's own number");
          const [found] = (await sock.onWhatsApp(number)) ?? [];
          if (!found?.exists) throw new Error(`${number} is not on WhatsApp`);
          target = found.jid;
        }
        await sock.sendMessage(target, { text });
      };
      startOpsAlerts((chatId, text) => (liveSendText ? liveSendText(chatId, text) : Promise.reject(new Error("WhatsApp not connected"))));
      if (!schedulerStarted && !SEARCH_ONLY_MODE) {
        schedulerStarted = true;
        startDepositScheduler((chatId, text) => sock.sendMessage(chatId, { text }).then(() => undefined));
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const m of messages) {
      if (!m.message || m.key.fromMe) continue; // ignore the bot's own messages, avoids reply loops
      const chatId = m.key.remoteJid;
      if (!chatId) continue;

      // Baileys can redeliver the same message on reconnect (confirmed
      // live: a real "Copy" acknowledgement went out twice for one message,
      // captured mid-flaky-signal in a user's screenshot) — messages.upsert
      // has no built-in dedup of its own. A bounded FIFO of recently-seen
      // message IDs is enough; a genuine redelivery arrives within the same
      // reconnect window, never after hundreds of other messages have
      // passed. No id at all (shouldn't normally happen) fails open —
      // processed rather than silently dropped.
      if (m.key.id) {
        if (recentMessageIds.has(m.key.id)) continue;
        recentMessageIds.add(m.key.id);
        if (recentMessageIds.size > RECENT_MESSAGE_IDS_MAX) {
          const oldest = recentMessageIds.values().next().value;
          if (oldest !== undefined) recentMessageIds.delete(oldest);
        }
      }

      const sender = {
        sendText: async (targetChatId: string, text: string) => {
          await sock.sendMessage(targetChatId, { text });
        },
        sendImage: async (targetChatId: string, buffer: Buffer, caption?: string) => {
          await sock.sendMessage(targetChatId, { image: buffer, caption });
        },
        // WhatsApp's "typing…" indicator — makes a multi-second (or
        // multi-minute, for a Book-on-Hold/balance sync) wait feel like
        // the bot is actually working rather than just gone silent. The
        // indicator times out client-side after a while, so callers doing
        // long operations re-send this periodically rather than once.
        setTyping: async (targetChatId: string) => {
          await sock.sendPresenceUpdate("composing", targetChatId).catch(() => {});
        },
      };

      const isGroup = chatId.endsWith("@g.us");

      // Search-only number: flight searches plus ID / ticket extraction from
      // images (same as the main bot). No deposit tracking, balance updates
      // or the rest of the full assistant.
      if (SEARCH_ONLY_MODE) {
        // Unwrap disappearing-message / view-once / edited wrappers — in a
        // group with disappearing messages on, the text sits inside
        // ephemeralMessage.message and was being missed.
        const content = normalizeMessageContent(m.message);
        const raw = content?.conversation || content?.extendedTextMessage?.text || content?.imageMessage?.caption || content?.documentMessage?.caption || "";
        console.log(
          `[search-only] ${isGroup ? "group" : "private"} message (${content ? Object.keys(content).join(",") : "empty"}) len=${raw.length}`
        );
        // A file sent as a document: PDFs are rendered page by page; a photo
        // sent "as document" is read like any other photo.
        const doc = content?.documentMessage;
        const docMime = doc?.mimetype ?? "";
        if (doc && (docMime === "application/pdf" || docMime.startsWith("image/"))) {
          const buffer = await downloadMediaMessage({ ...m, message: content } as never, "buffer", {}).catch((err) => {
            console.error(`[search-only] document download failed for ${chatId}:`, err);
            return null;
          });
          if (buffer) {
            const hasExplicitCommand = isExtractCommand(doc.caption ?? "");
            const task =
              docMime === "application/pdf"
                ? handleIncomingPdf({ chatId, isGroup, senderName: m.pushName ?? null, buffer, hasExplicitCommand }, sender)
                : handleIncomingImage(
                    {
                      chatId,
                      isGroup,
                      senderName: m.pushName ?? null,
                      buffer,
                      mimeType: docMime,
                      hasExplicitCommand,
                      messageId: m.key.id ?? null,
                      skipDepositTracking: true,
                      checkNote: true,
                    },
                    sender
                  );
            await task.catch((err) => console.error(`[search-only] document handling failed for ${chatId}:`, err));
          }
          continue;
        }
        if (content?.imageMessage) {
          const image = content.imageMessage;
          const buffer = await downloadMediaMessage({ ...m, message: content } as never, "buffer", {}).catch((err) => {
            console.error(`[search-only] image download failed for ${chatId}:`, err);
            return null;
          });
          if (buffer) {
            await handleIncomingImage(
              {
                chatId,
                isGroup,
                senderName: m.pushName ?? null,
                buffer,
                mimeType: image.mimetype || "image/jpeg",
                hasExplicitCommand: isExtractCommand(image.caption ?? ""),
                messageId: m.key.id ?? null,
                skipDepositTracking: true,
                checkNote: true,
              },
              sender
            ).catch((err) => console.error(`[search-only] image handling failed for ${chatId}:`, err));
          }
          continue;
        }
        // Extract/X/"use this name" as its own message: the replied-to image,
        // or (private chat) the last image sent here.
        if (isExtractCommand(raw)) {
          const contextInfo = content?.extendedTextMessage?.contextInfo;
          const quotedImage = contextInfo?.quotedMessage?.imageMessage;
          let buffer: Buffer | null = null;
          let mimeType = "image/jpeg";
          if (quotedImage && contextInfo) {
            const quotedMsg = {
              key: { remoteJid: chatId, id: contextInfo.stanzaId ?? undefined, participant: contextInfo.participant ?? undefined },
              message: contextInfo.quotedMessage ?? undefined,
            };
            buffer = await downloadMediaMessage(quotedMsg as never, "buffer", {}).catch(() => null);
            mimeType = quotedImage.mimetype || "image/jpeg";
          } else if (!isGroup) {
            const cached = getLastImage(chatId);
            if (cached) {
              buffer = cached.buffer;
              mimeType = cached.mimeType;
            }
          }
          if (buffer) {
            await handleIncomingImage(
              {
                chatId,
                isGroup,
                senderName: m.pushName ?? null,
                buffer,
                mimeType,
                hasExplicitCommand: true,
                messageId: (quotedImage ? contextInfo?.stanzaId : m.key.id) ?? null,
                skipDepositTracking: true,
                checkNote: true,
              },
              sender
            ).catch((err) => console.error(`[search-only] extract command failed for ${chatId}:`, err));
            continue;
          }
        }
        const senderKey = m.key as typeof m.key & { senderPn?: string; participantPn?: string; remoteJidAlt?: string };
        const senderIds = [senderKey.remoteJid, senderKey.senderPn, senderKey.participantPn, senderKey.remoteJidAlt];
        // The admin's first private message: alerts go to this chat from now on.
        if (!isGroup && saveAdminChatIfNew(chatId, senderIds)) {
          await sender
            .sendText(chatId, "✅ Alerts are on — this is your test alert. You'll get a message here if the flight search service restarts, stops answering, runs low on memory or has searches queuing.")
            .catch((err) => console.error("[ops-alerts] test alert reply failed:", err));
          if (isAlertsOnCommand(raw)) continue;
        }
        // "alerts on" from the admin in a private chat: alerts go to this chat.
        if (!isGroup && isAlertsOnCommand(raw)) {
          const result = registerAlertChat(chatId, senderIds);
          const text =
            result === "ok"
              ? "✅ Alerts are on. You'll get a message here if the flight search service restarts, stops answering, runs low on memory or has searches queuing."
              : result === "off"
                ? "Alerts aren't set up on this bot."
                : "Sorry, only the admin number can turn alerts on.";
          await sender.sendText(chatId, text).catch((err) => console.error("[ops-alerts] alerts-on reply failed:", err));
          continue;
        }
        if (!raw.trim()) continue;
        const searchText = isGroup
          ? normalizeNativeBotMention(raw, content?.extendedTextMessage?.contextInfo?.mentionedJid, sock.user)
          : raw;
        await handleSearchOnlyMessage({ chatId, isGroup, senderName: m.pushName ?? null, text: searchText }, sender).catch((err) =>
          console.error(`[whatsapp] search-only handling failed for ${chatId}:`, err)
        );
        continue;
      }

      // Passport photos need no @tdisbot mention even in a group (per
      // product decision — see imageHandler.ts), so this branch runs
      // BEFORE the group mention gate that guards the text branch below.
      // A caption of Extract/X/"use this name" on the image itself is how
      // a group chat opts a ticket screenshot into extraction (see
      // imageHandler.ts's checkTicket gating).
      if (m.message.imageMessage) {
        const buffer = await downloadMediaMessage(m, "buffer", {});
        const caption = m.message.imageMessage.caption ?? "";
        await handleIncomingImage(
          {
            chatId,
            isGroup,
            senderName: m.pushName ?? null,
            buffer,
            mimeType: m.message.imageMessage.mimetype || "image/jpeg",
            hasExplicitCommand: isExtractCommand(caption),
            messageId: m.key.id ?? null,
          },
          sender
        ).catch((err) => console.error(`[whatsapp] handling image from ${chatId} failed:`, err));
        continue;
      }

      const rawText = m.message.conversation || m.message.extendedTextMessage?.text || "";
      if (!rawText.trim()) continue; // non-text, non-image message (audio, etc.) — not handled
      const text = isGroup ? normalizeNativeBotMention(rawText, m.message.extendedTextMessage?.contextInfo?.mentionedJid, sock.user) : rawText;

      // Deposit-tracking's "credited"/"not credited" tag — checked BEFORE
      // the group @tdisbot mention gate below, same as the extract-command
      // bypass further down: a natural follow-up reply to a screenshot
      // just posted shouldn't need re-addressing the bot every time (see
      // depositTracking.ts's module doc comment for the full reasoning).
      // Only acts when there's actually a pending screenshot to tag —
      // otherwise falls through to ordinary message handling unchanged.
      const depositDecision = isPaymentTagReply(text);
      if (depositDecision) {
        const quotedMessageId = m.message.extendedTextMessage?.contextInfo?.stanzaId ?? null;
        await handlePaymentTagReply(chatId, quotedMessageId, depositDecision, text, (replyText) => sender.sendText(chatId, replyText)).catch(
          (err) => console.error(`[whatsapp] deposit tag reply failed for chat ${chatId}:`, err)
        );
        continue;
      }

      // Nightly "Balance Update" post — same bypass-the-mention-gate
      // reasoning as the deposit tag check above: a human dropping the
      // team's overnight balances into the group shouldn't need to
      // @-mention the bot for it to notice. Always silent (see
      // balanceUpdateTracking.ts) — a failure here is only ever logged,
      // never surfaced as a reply, since this is passive background
      // accounting nobody's waiting on a response to.
      if (isBalanceUpdateMessage(text)) {
        await handleBalanceUpdateMessage(chatId, text).catch((err) => console.error(`[whatsapp] balance update forward failed for chat ${chatId}:`, err));
        continue;
      }

      // Extract/X/"use this name" sent as its OWN message (not a caption)
      // targets a previously-sent ticket screenshot — a real WhatsApp
      // reply-to-the-image when there is one (works in groups, the only
      // path spec allows there since it's an explicit, unambiguous target),
      // else the most recently seen image in THIS chat (private chats
      // only — a group has multiple people's images in flight, so falling
      // back to "whichever was most recent" there could grab the wrong
      // person's screenshot). Bypasses the group @tdisbot mention gate
      // entirely, same as image messages already do above.
      if (isExtractCommand(text)) {
        const quotedImage = m.message.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage;
        let buffer: Buffer | null = null;
        let mimeType = "image/jpeg";

        if (quotedImage) {
          const contextInfo = m.message.extendedTextMessage!.contextInfo!;
          const quotedMsg = {
            key: {
              remoteJid: chatId,
              id: contextInfo.stanzaId ?? undefined,
              participant: contextInfo.participant ?? undefined,
            },
            message: contextInfo.quotedMessage ?? undefined,
          };
          buffer = await downloadMediaMessage(quotedMsg as never, "buffer", {}).catch(() => null);
          mimeType = quotedImage.mimetype || "image/jpeg";
        } else if (!isGroup) {
          const cached = getLastImage(chatId);
          if (cached) {
            buffer = cached.buffer;
            mimeType = cached.mimeType;
          }
        }

        if (buffer) {
          // Extract/X targets a previously-posted image, not this text
          // message — the quoted image's own stanzaId is its message ID
          // (deposit-tracking keys pending screenshots off exactly that),
          // falling back to this message's own ID for the cached-image path
          // (private chats only, where there is no quoted message to key on).
          const sourceMessageId = quotedImage
            ? m.message.extendedTextMessage?.contextInfo?.stanzaId ?? null
            : m.key.id ?? null;
          await handleIncomingImage(
            { chatId, isGroup, senderName: m.pushName ?? null, buffer, mimeType, hasExplicitCommand: true, messageId: sourceMessageId },
            sender
          ).catch((err) => console.error(`[whatsapp] handling extract command from ${chatId} failed:`, err));
          continue;
        }
        // No image to act on (nothing cached / not replying to one) — fall
        // through and let it be handled as an ordinary chat message.
      }

      const incoming: IncomingMessage = {
        chatId,
        isGroup,
        senderName: m.pushName ?? null,
        text,
      };

      await handleIncomingMessage(incoming, sender).catch((err) =>
        console.error(`[whatsapp] handling message from ${chatId} failed:`, err)
      );
    }
  });
}
