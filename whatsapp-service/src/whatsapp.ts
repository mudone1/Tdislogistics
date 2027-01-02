import { plainLetters } from "../../src/modules/travel-assistant/formatting/cabinFonts";
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  normalizeMessageContent,
  proto,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import { CHANNEL_ID } from "./monitoring";
import { LoginPool, filePoolStore } from "./loginPool";
import { sendAlbum } from "./album";
import { fileWatchStore, isBareMonitorTrigger, isMonitorTrigger } from "./seatWatch";
import P from "pino";
import { readFileSync, readdirSync, rmSync } from "fs";
import { join } from "path";
import { handleIncomingMessage, type IncomingMessage } from "./messageHandler";
import { handleIncomingImage, isExtractCommand } from "./imageHandler";
import { handleIncomingPdf, pdfToPngPages } from "./pdfHandler";
import { confirmStatuses } from "./statusAck";
import { UnopenedMessages, closeReason, hasContent, shouldRead, skipAskingOwnPhone } from "./missedMessages";
import { isAlertsOnCommand, registerAlertChat, saveAdminChatIfNew, startOpsAlerts } from "./opsAlerts";

// The live connection's send, for alerts that outlive one socket (it is
// replaced on every reconnect).
let liveSendText: ((chatId: string, text: string) => Promise<void>) | null = null;
// Group subject lookup on the live connection (booking desk).
let liveGroupName: ((chatId: string) => Promise<string>) | null = null;
// Group description lookup (partner groups' default phone/email for B requests).
let liveGroupDescription: ((chatId: string) => Promise<string>) | null = null;
import { BookingDesk, TICKETERS_GROUP, bookingDeskEnabled, setDeskWording, fileControlRoomStore, filePayStore, filePickStore, isBareTrigger, isBookingTrigger, isCancelCommand, isOpenTicketTrigger, isRebookTrigger, isRescheduleTrigger, withoutTimeLimit } from "./bookingDesk";
import { bookingDeskApi } from "./bookingDeskApi";
import { DEPOSIT_GROUP, isBalanceUpdateRequest } from "./dailyReport";
import { alertNumber } from "./opsAlerts";
import { getLastImage, setLastImage } from "./lastImageCache";

// One booking desk per process: its requests and reminders outlive both a
// single message and a reconnect.
const controlRoom = fileControlRoomStore(alertNumber);
// "BOT_TDIS CONTROL ROOM", for a number whose own control room was never set.
const CONTROL_ROOM_GROUP = "120363429076598802@g.us";
const loginPool = new LoginPool(filePoolStore(), alertNumber);
const bookingDesk = new BookingDesk(
  bookingDeskApi,
  {
    sendText: async (chatId, text) => {
      await gateway.send(chatId, { kind: "text", text }, { workflow: "BOOKING" });
    },
    sendImage: async (chatId, buffer, caption) => {
      await gateway.send(chatId, { kind: "image", buffer, caption }, { workflow: "BOOKING" });
    },
    sendImages: async (chatId, images, caption) => {
      await gateway.send(chatId, { kind: "album", images, caption }, { workflow: "BOOKING" });
    },
    groupName: (chatId) => (liveGroupName ? liveGroupName(chatId) : Promise.resolve("a group")),
    groupDescription: (chatId) => (liveGroupDescription ? liveGroupDescription(chatId) : Promise.resolve("")),
    active: () => deskOn() && !isPaused("BOOKING") && !!liveGroupName,
    record: (e) => opsEvent("DESK_RESULT", e.result === "failed" ? "WARN" : "INFO", { workflow: "BOOKING", detail: e }),
  },
  controlRoom,
  loginPool,
  fileWatchStore(),
  filePickStore(),
  filePayStore()
);
import { PaymentSlips, SLIP_WAIT_MS, fileSlipStore } from "./paymentSlips";
import { PaymentConfirmations, fileConfirmationStore } from "./paymentConfirmations";
import { quotedSlip, slipRef } from "./slipRef";

// "Payment received with many thanks", sent to the group whose payment is confirmed.
const confirmedSticker = () => readFileSync(join(process.cwd(), "assets", "payment-confirmed.webp"));
let liveGroups: (() => Promise<{ id: string; name: string }[]>) | null = null;
const paymentConfirmations = new PaymentConfirmations(
  {
    on: () => featureOn("PAYMENT_CONFIRMATION", false), // off unless switched on in the dashboard (TDIS, 2026-12-20)
    // Null while paused: it is sent once automation is on again.
    sendText: async (chatId, text) => (isPaused("OCR") ? null : gateway.send(chatId, { kind: "text", text }, { workflow: "OCR" })),
    sendSticker: async (chatId, slip) => isPaused("OCR") ? null : gateway.send(chatId, { kind: "sticker", buffer: confirmedSticker(), replyTo: slip }, { workflow: "OCR" }),
    groupName: (chatId) => (liveGroupName ? liveGroupName(chatId) : Promise.resolve("")),
    groups: () => (liveGroups ? liveGroups() : Promise.resolve([])),
    say: (key, vars) => replyText(key, vars), // not `replyText` itself: it is imported further down
  },
  fileConfirmationStore()
);
// When a message was sent (WhatsApp gives seconds).
const postedAt = (m: { messageTimestamp?: unknown }): number | undefined => Number(m.messageTimestamp) * 1000 || undefined;

// What to call a private chat that paid.
const privateChatNames = new Map<string, string>();

// "Thank you boss" for a customer's payment slip, unless a refund is mentioned.
const paymentSlips = new PaymentSlips(
  async (chatId) => {
    if (isPaused("OCR") || !featureOn("DOCUMENTS")) return false;
    return (await gateway.send(chatId, { kind: "text", text: replyText("payment.slip_received") }, { workflow: "OCR" })) !== null;
  },
  fileSlipStore(),
  () => connectionStatus === "open",
  SLIP_WAIT_MS,
  (chatId, payments) => paymentConfirmations.received(chatId, payments, privateChatNames.get(chatId) ?? null)
);
import { isPaymentTagReply, handlePaymentTagReply } from "./depositTracking";
import { isBalanceUpdateMessage, handleBalanceUpdateMessage } from "./balanceUpdateTracking";
import { startDepositScheduler } from "./depositScheduler";
import { BOT_MENTION_TRIGGER, MAIN_APP_URL, SEARCH_ONLY_MODE } from "./config";
import { answerDraft, fetchDraft, fileMailGroupStore, isDraftRequest, isSetMailGroup } from "./mailGroup";
import { handleSearchOnlyMessage } from "./searchOnly";
import { checkIssuedTicket } from "./issuedTickets";
import { messageDeleted } from "./voidedTickets";
import { decodePicture, decodeReply, fetchPictureLines, hasFlightLines, isDecodeCommand } from "./decodeItinerary";
import { isVersionCommand, versionReply } from "./version";
import { aiUsageReply, parseAiUsageCommand } from "./aiUsageCommand";
import { OWN_GROUPS, PartnerNews, filePartnerNewsStore } from "./partnerNews";
import { AUCTION_FILE, AuctionCountdown, fileAuctionStore, parseAuctionCommand } from "./auctionCountdown";
import { sendTimedSticker } from "./timedSticker";
import { isOutOfCredit } from "./readFailure";
import { AviationNews, fetchNews, fileNewsStore, isNewsCommand, newsNumber } from "./aviationNews";
import { NewsVideo, fileVideoStore, makeVideo, newsVideoUrl } from "./newsVideo";
const INNOVATIONS_GROUP = "120363397133559141@g.us";
import { correctBotMessage, correctedAmount, editSentMessage, isMember } from "./correctCommand";
import { deleteBotMessage, isDeleteCommand } from "./deleteCommand";
import { outboxReleaser, bindSocketSend, featureOn, gateway, isPaused, recordExtraction, recordInbound, markInbound, replyText, noteFeedback, noteGroupTitle, opsEvent, seenInboundBefore, setConnectionState, sentAt, sentByBot, setGroupTitle, type ExtractionReport, type Workflow } from "./monitoring";
import { contentTypeOf } from "./monitoring/identity";

// What this number does is set per number in the ops dashboard; the env
// settings are the defaults until a switch is set there.
const deskOn = () => featureOn("BOOKING_DESK", bookingDeskEnabled());
// The desk's fixed messages follow the dashboard's edited wording.
setDeskWording(replyText);
bookingDesk.startWatching();

// The same stories as a short video, to the boss's private chat only (TDIS, 2026-12-31).
const newsStore = fileNewsStore();
const newsVideo = new NewsVideo(
  {
    url: newsVideoUrl,
    chat: () => newsStore.load().chatId,
    ready: () => connectionStatus === "open" && !isPaused(),
    send: async (chatId, payload) => (await gateway.send(chatId, payload, { workflow: "GENERAL" })) !== null,
    make: makeVideo(MAIN_APP_URL),
  },
  fileVideoStore()
);
newsVideo.start();

// The day's Nigerian aviation news, to Innovations; "news" in private still
// answers the boss (TDIS, 2026-12-28).
const aviationNews = new AviationNews(
  {
    number: newsNumber,
    group: INNOVATIONS_GROUP,
    ready: () => connectionStatus === "open" && !isPaused(),
    send: async (chatId, text) => (await gateway.send(chatId, { kind: "text", text }, { workflow: "GENERAL" })) !== null,
    fetch: fetchNews(MAIN_APP_URL),
    sentDaily: (day, stories) => newsVideo.add(day, stories),
  },
  newsStore
);
aviationNews.start();

// News for the partner groups: shown in Innovations first, where staff reply
// Y, N or E to the bot's question (TDIS, 2026-12-26).
const partnerNews = new PartnerNews(
  {
    send: async (chatId, text) => gateway.send(chatId, { kind: "text", text }, { workflow: "GENERAL" }),
    groups: () => (liveGroups ? liveGroups() : Promise.reject(new Error("WhatsApp is not connected"))),
    ready: () => connectionStatus === "open" && !isPaused() && !isPaused("GENERAL"),
  },
  filePartnerNewsStore()
);
outboxReleaser.onPartnerNews = (chatId, text) => partnerNews.propose(chatId, text);

// Where "draft ..." writes airline mails, besides the control room: the mail
// group, and TDIS TICKETERS, where staff first asked for one (2026-12-23).
const mailGroup = fileMailGroupStore(alertNumber);

// The auction countdown: stickers to a customer group, set and confirmed in
// the control room (TDIS, 2026-12-31).
const auctionRoom = () => controlRoom.get() ?? CONTROL_ROOM_GROUP;
const auction = new AuctionCountdown(
  {
    room: auctionRoom,
    testChat: () => newsStore.load().chatId, // the owner's, as for the news video
    tell: async (text) => gateway.send(auctionRoom(), { kind: "text", text }, { workflow: "GENERAL" }),
    sticker: async (chatId, buffer, wanted) => gateway.send(chatId, { kind: "sticker", buffer, wanted }, { workflow: "GENERAL", onTime: true }),
    groups: () => (liveGroups ? liveGroups() : Promise.reject(new Error("WhatsApp is not connected"))),
    isStaffGroup: (id) => OWN_GROUPS.has(id) || [auctionRoom(), mailGroup.get(), loginPool.group()].includes(id),
    ready: () => deskOn() && connectionStatus === "open" && !isPaused() && !isPaused("GENERAL"),
    othersWaiting: () => bookingDesk.questionsWaiting(),
  },
  fileAuctionStore()
);
auction.start();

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
const unopened = new UnopenedMessages();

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
  reconnectDelayMs = Math.min(Math.max(reconnectDelayMs * 2, 2_000), 60_000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWhatsApp().catch((err) => {
      console.error("[whatsapp] reconnect failed:", err);
      scheduleReconnect();
    });
  }, delay);
}

// WhatsApp's own login files in AUTH_DIR. The bot's settings kept in the
// same folder (control room, alert chat, switches) stay.
const KEEP_IN_AUTH_DIR = new Set(["booking-control-room.txt", "ops-alert-chat.txt", "tdis-control-state.json", AUCTION_FILE]);
function clearLoginFiles(): void {
  try {
    for (const name of readdirSync(AUTH_DIR)) {
      if (!KEEP_IN_AUTH_DIR.has(name) && name.endsWith(".json")) rmSync(join(AUTH_DIR, name), { force: true });
    }
    console.log("[whatsapp] login files cleared — a new QR will be shown");
  } catch (err) {
    console.error("[whatsapp] could not clear login files:", err);
  }
}

export async function connectWhatsApp(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const version = await currentWaWebVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    placeholderResendCache: skipAskingOwnPhone,
    logger: P({ level: "silent" }) as never, // Baileys' logger type is a structural subset of pino's; silent is all we need
  });

  confirmStatuses(sock);
  sock.ev.on("creds.update", saveCreds);

  // Every automated send goes through the monitoring gateway (see
  // monitoring/gateway.ts) — this is the only place the socket itself sends.
  // Set here, not at load: "./monitoring" isn't ready while this file loads.
  gateway.setNoPause((chatJid) => chatJid === controlRoom.get() || chatJid === mailGroup.get());
  bindSocketSend(async (jid, payload) => {
    if (payload.kind === "album") return sendAlbum(sock, jid, payload.images, payload.caption);
    const sent =
      payload.kind === "text"
        ? await sock.sendMessage(jid, { text: payload.text })
        : payload.kind === "sticker" && payload.wanted
          ? { key: { id: await sendTimedSticker(sock, jid, payload.buffer, payload.wanted) } }
        : payload.kind === "sticker"
          ? await sock.sendMessage(jid, { sticker: payload.buffer }, payload.replyTo ? { quoted: quotedSlip(jid, payload.replyTo) } : undefined)
          : payload.kind === "pdf"
            ? await sock.sendMessage(jid, { document: payload.buffer, mimetype: "application/pdf", fileName: payload.fileName, caption: payload.caption })
            : payload.kind === "video"
              ? await sock.sendMessage(jid, { video: payload.buffer, mimetype: "video/mp4", caption: payload.caption })
              : await sock.sendMessage(jid, { image: payload.buffer, caption: payload.caption });
    return sent?.key?.id ?? null;
  });

  // Delivery/read receipts for the bot's own messages (where WhatsApp
  // provides them). Status numbers: 0 ERROR, 2 SERVER_ACK, 3 DELIVERY_ACK,
  // 4 READ, 5 PLAYED.
  // Group renamed — keep the dashboard's group name current.
  sock.ev.on("groups.update", (updates) => {
    for (const g of updates) if (g.id && g.subject) setGroupTitle(g.id, g.subject);
  });

  // Corrections WhatsApp turned down after they were sent: edit id → what to say.
  const editRefused = new Map<string, () => void>();

  // Voided and restored tickets: the control room only.
  const ticketNews = {
    tell: (text: string) => gateway.send(controlRoom.get() ?? CONTROL_ROOM_GROUP, { kind: "text", text }, { workflow: "BOOKING", inReplyToId: null }),
  };

  sock.ev.on("messages.update", (updates) => {
    for (const u of updates) {
      // Deleted for everyone: an issued ticket's picture means a voided ticket.
      if (deskOn() && u.key?.id && u.update?.messageStubType === proto.WebMessageInfo.StubType.REVOKE) {
        const by = u.update.key?.participant ?? u.key.participant ?? null;
        void messageDeleted(u.key.id, by, ticketNews).catch((err) => console.error(`[voided-ticket] ${u.key.id} failed:`, err));
        continue;
      }
      // Edited: a "B" on it books the new text. The old one may still come with the tag.
      const edit = deskOn() && u.key?.id ? normalizeMessageContent(u.update?.message?.editedMessage?.message ?? undefined) : undefined;
      if (edit) {
        const text = edit.conversation || edit.extendedTextMessage?.text || edit.imageMessage?.caption || edit.documentMessage?.caption || "";
        console.log(`[edit] ${u.key.remoteJid} ${u.key.id}: edited, ${text.length} characters`);
        bookingDesk.edited(u.key.id!, plainLetters(text), u.key.participant ?? (u.key.fromMe ? null : u.key.remoteJid ?? null));
        continue;
      }
      const status = u.update?.status;
      if (!u.key?.fromMe || !u.key.id || status == null) continue;
      if (status === 0) editRefused.get(u.key.id)?.();
      if (status === 0) gateway.onReceipt(u.key.id, "FAILED");
      else if (status === 3) gateway.onReceipt(u.key.id, "DELIVERED");
      else if (status >= 4) gateway.onReceipt(u.key.id, "READ");
    }
  });

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      // Waiting for a scan isn't a fault: QR rounds that expire mustn't
      // grow the reconnect wait.
      reconnectDelayMs = 2_000;
      latestQR = qr;
      connectionStatus = "connecting";
      console.log("\nScan this QR code with WhatsApp (Settings -> Linked Devices -> Link a Device):\n");
      console.log("Or, more reliably, open this service's /qr HTTP endpoint in a browser.\n");
      qrcode.generate(qr, { small: true });
      opsEvent("QR_ISSUED", "WARN");
      setConnectionState("CONNECTING");
    }

    if (connection === "close") {
      connectionStatus = "closed";
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      const reason = closeReason(lastDisconnect?.error);
      console.log(`[whatsapp] connection closed (statusCode=${statusCode}, ${reason}) — ${loggedOut ? "logged out — clearing the login, new QR next" : "reconnecting"}`);
      opsEvent("CONNECTION_CLOSE", loggedOut ? "ERROR" : "WARN", { detail: { statusCode: statusCode ?? null, loggedOut, reason } });
      setConnectionState("CLOSED");
      if (statusCode === DisconnectReason.restartRequired) {
        // Right after a QR scan WhatsApp asks for a restart, and the phone
        // only waits a few seconds: reconnect at once. (2026-12-14: after a
        // long QR wait the backoff had grown to 60s, so the phone said
        // "couldn't link device" and the link was cancelled with 401.)
        reconnectDelayMs = 0;
        scheduleReconnect();
      } else if (loggedOut) {
        // The login is gone for good (unlinked, or a failed link): drop
        // WhatsApp's login files and show a fresh QR, instead of sitting
        // logged out until someone redeploys.
        clearLoginFiles();
        reconnectDelayMs = 5_000;
        scheduleReconnect();
      } else {
        scheduleReconnect();
      }
    } else if (connection === "open") {
      latestQR = null;
      reconnectDelayMs = 2_000;
      connectionStatus = "open";
      console.log("[whatsapp] connected");
      paymentSlips.resume();
      partnerNews.resume();
      liveGroups = async () => Object.values(await sock.groupFetchAllParticipating()).map((g) => ({ id: g.id, name: g.subject }));
      opsEvent("CONNECTION_OPEN", "INFO");
      setConnectionState("OPEN");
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
      liveGroupName = (chatId) => sock.groupMetadata(chatId).then((g) => g.subject);
      paymentConfirmations.resume();
      liveGroupDescription = (chatId) => sock.groupMetadata(chatId).then((g) => g.desc ?? "");
      startOpsAlerts((chatId, text) => (liveSendText ? liveSendText(chatId, text) : Promise.reject(new Error("WhatsApp not connected"))));
      if (!schedulerStarted && !SEARCH_ONLY_MODE) {
        schedulerStarted = true;
        startDepositScheduler((chatId, text, workflow) => gateway.send(chatId, { kind: "text", text }, { workflow }).then(() => undefined));
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    for (const m of messages) {
      if (m.key.fromMe) continue; // ignore the bot's own messages, avoids reply loops
      const chatId = m.key.remoteJid;
      if (!chatId) continue;
      // Delivered but unreadable: Baileys asks the sender's phone to send it
      // again, and it then arrives here as a normal message.
      const couldNotOpen = m.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT;
      if (!m.message || (couldNotOpen && !hasContent(m.message))) {
        if (couldNotOpen && m.key.id && unopened.failed(m.key.id, Number(m.messageTimestamp ?? 0))) {
          const why = m.messageStubParameters?.[0] ?? "unknown";
          console.warn(`[missed] ${chatId} ${m.key.id}: couldn't be opened (${why}), asking the sender's phone again`);
          if (chatId !== "status@broadcast") opsEvent("MESSAGE_UNOPENED", "INFO", { chatJid: chatId, waMessageId: m.key.id, detail: { reason: why } });
        }
        continue;
      }
      if (m.message.secretEncryptedMessage) console.log(`[edit] ${chatId} ${m.key.id}: came locked (type ${m.message.secretEncryptedMessage.secretEncType}), not read`);
      const again = m.key.id ? unopened.opened(m.key.id) : null;
      if (again !== null) {
        console.log(`[missed] ${chatId} ${m.key.id}: arrived again after ${again.seconds}s${again.tooLate ? ", first sent too long ago to answer" : ""}`);
        if (chatId !== "status@broadcast") opsEvent("MESSAGE_RECOVERED", "INFO", { chatJid: chatId, waMessageId: m.key.id, detail: again });
      }
      if (!shouldRead(type, chatId, Number(m.messageTimestamp ?? 0))) continue;

      // Baileys can redeliver the same message on reconnect (confirmed
      // live: a real "Copy" acknowledgement went out twice for one message,
      // captured mid-flaky-signal in a user's screenshot) — messages.upsert
      // has no built-in dedup of its own. A bounded FIFO of recently-seen
      // message IDs is enough; a genuine redelivery arrives within the same
      // reconnect window, never after hundreds of other messages have
      // passed. No id at all (shouldn't normally happen) fails open —
      // processed rather than silently dropped.
      if (m.key.id) {
        if (recentMessageIds.has(m.key.id)) {
          opsEvent("DUPLICATE_INBOUND_PREVENTED", "INFO", { chatJid: chatId, waMessageId: m.key.id, detail: { source: "memory" } });
          continue;
        }
        recentMessageIds.add(m.key.id);
        if (recentMessageIds.size > RECENT_MESSAGE_IDS_MAX) {
          const oldest = recentMessageIds.values().next().value;
          if (oldest !== undefined) recentMessageIds.delete(oldest);
        }
        // The in-memory set above is empty after a restart; the monitoring
        // database remembers what was already received before it.
        if (await seenInboundBefore(m.key.id)) {
          opsEvent("DUPLICATE_INBOUND_PREVENTED", "INFO", { chatJid: chatId, waMessageId: m.key.id, detail: { source: "database" } });
          continue;
        }
      }
      if (type !== "notify") console.log(`[missed] ${chatId} ${m.key.id}: arrived labelled "${type}", read anyway`);

      const inboundId = m.key.id ?? null;
      const contentType = contentTypeOf(normalizeMessageContent(m.message) as Record<string, unknown> | undefined);
      if (inboundId && contentType) {
        recordInbound({
          chatJid: chatId,
          participantJid: chatId.endsWith("@g.us") ? m.key.participant ?? null : chatId,
          waMessageId: inboundId,
          pushName: m.pushName ?? null,
          contentType,
          timestampSec: Number(m.messageTimestamp ?? 0) || null,
          chatPhoneJid: chatId.endsWith("@g.us") ? null : m.key.senderPn ?? null,
          participantPhoneJid: chatId.endsWith("@g.us") ? m.key.participantPn ?? null : m.key.senderPn ?? null,
        });
        const words = normalizeMessageContent(m.message);
        noteFeedback(chatId, inboundId, words?.conversation || words?.extendedTextMessage?.text || "");
        if (chatId.endsWith("@g.us")) noteGroupTitle(chatId, () => sock.groupMetadata(chatId).then((g) => g.subject));
      }

      // Recorded, but nothing is answered, read or booked for it now.
      if (again?.tooLate) {
        markInbound(inboundId, "IGNORED", "arrived_too_late");
        continue;
      }

      // Workflow this message was routed to — set per branch below, used to
      // attribute the replies sent for it.
      let workflow: Workflow = "GENERAL";
      const sendCtx = (targetChatId: string, override?: Workflow) => ({
        workflow: override ?? workflow,
        inReplyToId: targetChatId === chatId ? inboundId : null,
      });

      const sender = {
        sendText: async (targetChatId: string, text: string, opts?: { workflow?: Workflow }) => {
          await gateway.send(targetChatId, { kind: "text", text }, sendCtx(targetChatId, opts?.workflow));
        },
        sendImage: async (targetChatId: string, buffer: Buffer, caption?: string, opts?: { workflow?: Workflow }) => {
          await gateway.send(targetChatId, { kind: "image", buffer, caption }, sendCtx(targetChatId, opts?.workflow));
        },
        markInbound: (outcome: "IGNORED" | "FILTERED" | "FAILED" | "DEFERRED", reason: string, errorDetail?: string) =>
          markInbound(inboundId, outcome, reason, errorDetail ?? null),
        recordExtraction: (report: ExtractionReport, commanded: boolean) => recordExtraction(report, { chatJid: chatId, waMessageId: inboundId, commanded }),
        reportReadFailure: async (what: "picture" | "PDF", from: string | null, reason: string) => {
          if (isOutOfCredit(reason)) return console.warn(`[whatsapp] unread ${what} in ${chatId}: the AI is out of credit, control room not told`);
          try {
            const group = isGroup ? (await liveGroupName?.(chatId).catch(() => "")) || "a group" : "a private chat";
            const text = replyText("doc.read_failed", { what, group, sender: from ?? "someone", reason: reason.slice(0, 700) });
            await gateway.send(controlRoom.get() ?? CONTROL_ROOM_GROUP, { kind: "text", text }, { workflow: "OCR", inReplyToId: null });
          } catch (err) {
            console.error(`[whatsapp] couldn't tell the control room about an unread ${what} from ${chatId}:`, err);
          }
        },
        // WhatsApp's "typing…" indicator — makes a multi-second (or
        // multi-minute, for a Book-on-Hold/balance sync) wait feel like
        // the bot is actually working rather than just gone silent. The
        // indicator times out client-side after a while, so callers doing
        // long operations re-send this periodically rather than once.
        setTyping: async (targetChatId: string) => {
          if (isPaused()) return; // no "typing…" while automation is paused
          await sock.sendPresenceUpdate("composing", targetChatId).catch(() => {});
        },
      };

      // Staff: whoever is in the control room or TDIS TICKETERS.
      const isStaff = async (): Promise<boolean> => {
        const key = m.key as typeof m.key & { senderPn?: string; participantPn?: string; participantAlt?: string; senderLid?: string; participantLid?: string };
        const ids = [m.key.participant ?? m.key.remoteJid, key.senderPn, key.participantPn, key.participantAlt, key.participantLid, key.senderLid];
        for (const staff of [controlRoom.get() ?? CONTROL_ROOM_GROUP, TICKETERS_GROUP]) {
          const members = await sock.groupMetadata(staff).then((g) => g.participants, () => []);
          if (isMember(ids, members)) return true;
        }
        return false;
      };

      // "D" replying to a message the bot sent: deleted for everyone, at once
      // and even while paused. Nothing is said, and the other number stays quiet.
      {
        const said = normalizeMessageContent(m.message)?.extendedTextMessage;
        const quotedId = said?.contextInfo?.stanzaId;
        if (quotedId && isDeleteCommand(said?.text ?? "", quotedId)) {
          const result = await deleteBotMessage(chatId, quotedId, {
            sentByBot,
            remove: async (jid, id) => void (await sock.sendMessage(jid, { delete: { remoteJid: jid, id, fromMe: true } })),
          });
          console.log(`[delete] ${chatId} ${quotedId}: ${result}`);
          if (result === "failed") markInbound(inboundId, "FAILED", "delete_failed");
          else markInbound(inboundId, "IGNORED", result === "deleted" ? "bot_message_deleted" : "not_this_bots_message");
          continue;
        }
      }

      // "correct 910,998" replying to a message the bot sent: staff only, the
      // amount in it is edited; anything that stops it is told to the control
      // room. Works while paused, as "D" does.
      {
        const said = normalizeMessageContent(m.message)?.extendedTextMessage;
        const quotedId = said?.contextInfo?.stanzaId;
        const amount = correctedAmount(said?.text ?? "", quotedId);
        if (quotedId && amount) {
          const quoted = normalizeMessageContent(said?.contextInfo?.quotedMessage ?? undefined);
          const picture = !!quoted?.imageMessage;
          const group = (await liveGroupName?.(chatId).catch(() => "")) || "a chat";
          const tellControlRoom = (text: string) => gateway.send(controlRoom.get() ?? CONTROL_ROOM_GROUP, { kind: "text", text }, { workflow: "GENERAL", inReplyToId: null });
          const result = await correctBotMessage(
            { chatJid: chatId, quotedId, amount, group, quotedText: quoted?.imageMessage?.caption || quoted?.extendedTextMessage?.text || quoted?.conversation || "" },
            {
              sentAt,
              isStaff,
              edit: async (text) => {
                const editId = await editSentMessage(sock, chatId, quotedId, text, picture);
                editRefused.set(editId, () => {
                  editRefused.delete(editId);
                  void tellControlRoom(`⚠️ Amount not corrected to ${amount} in ${group}: WhatsApp didn't take the edit. Please reply to it in the group with the right amount.`).catch((err) => console.error("[correct] control room notice failed:", err));
                });
                setTimeout(() => editRefused.delete(editId), 5 * 60_000).unref();
              },
              tellControlRoom,
            }
          );
          console.log(`[correct] ${chatId} ${quotedId}: ${result}`);
          // Someone else's message (or the other number's): an ordinary message here.
          if (result !== "not_ours") {
            if (result === "failed") markInbound(inboundId, "FAILED", "correct_failed");
            else markInbound(inboundId, result === "corrected" ? "ANSWERED" : "IGNORED", `correct_${result}`);
            continue;
          }
        }
      }

      // "auction ..." and the yes or no to its question: the control room only,
      // on the desk's number. While paused only a cancel is taken.
      if (chatId === auctionRoom() && deskOn()) {
        const said = normalizeMessageContent(m.message);
        const text = said?.conversation || said?.extendedTextMessage?.text || "";
        const took =
          (!isPaused() && !isPaused("GENERAL")) || parseAuctionCommand(text)?.kind === "cancel"
            ? auction.take({ chatId, text, senderId: m.key.participant ?? chatId, senderName: m.pushName ?? "", quotedId: said?.extendedTextMessage?.contextInfo?.stanzaId ?? null })
            : null;
        if (took) {
          markInbound(inboundId, "ANSWERED", "auction");
          void took.catch((err) => console.error("[auction] command failed:", err));
          continue;
        }
      }

      // Paused (globally): keep the message on record as DEFERRED and do
      // nothing else — no assistant call, no search, no booking, no reply.
      // The WhatsApp connection itself stays up.
      if (isPaused()) {
        markInbound(inboundId, "DEFERRED", "paused_global");
        continue;
      }

      const isGroup = chatId.endsWith("@g.us");

      // "version": staff only, and only in a private chat (TDIS, 2026-12-26); in a
      // group it is ordinary chat.
      {
        const said = normalizeMessageContent(m.message);
        if (isVersionCommand(said?.conversation || said?.extendedTextMessage?.text || "") && !isGroup && (await isStaff())) {
          markInbound(inboundId, "ANSWERED", "version");
          void gateway.send(chatId, { kind: "text", text: versionReply() }, { workflow: "GENERAL", inReplyToId: inboundId }).catch((err) => console.error("[version] reply failed:", err));
          continue;
        }
        // "auction test" from the owner in private: the stickers come here (TDIS, 2026-12-31).
        if (!isGroup && deskOn() && !isPaused("GENERAL") && parseAuctionCommand(said?.conversation || said?.extendedTextMessage?.text || "")?.kind === "test") {
          const key = m.key as typeof m.key & { senderPn?: string; remoteJidAlt?: string };
          if (aviationNews.isBoss(chatId, [m.key.remoteJid, key.senderPn, key.remoteJidAlt])) {
            markInbound(inboundId, "ANSWERED", "auction");
            void auction.testInPrivate(chatId, (text) => gateway.send(chatId, { kind: "text", text }, { workflow: "GENERAL" })).catch((err) => console.error("[auction] test failed:", err));
            continue;
          }
        }
        // "ai usage" / "ai limit 400": the control room only, answered by the desk's number.
        if (chatId === (controlRoom.get() ?? CONTROL_ROOM_GROUP) && deskOn()) {
          const ask = parseAiUsageCommand(said?.conversation || said?.extendedTextMessage?.text || "");
          if (ask) {
            markInbound(inboundId, "ANSWERED", "ai_usage");
            void aiUsageReply(ask.limit)
              .then((text) => gateway.send(chatId, { kind: "text", text }, { workflow: "GENERAL", inReplyToId: inboundId }))
              .catch((err) => console.error("[ai-usage] reply failed:", err));
            continue;
          }
        }
        // Y, N or E tagged to the bot's question about the partner groups.
        if (isGroup && m.key.id) {
          const reply = said?.extendedTextMessage;
          const took = partnerNews.reply(chatId, { id: m.key.id, text: reply?.text ?? "", quotedId: reply?.contextInfo?.stanzaId ?? null });
          if (took) {
            markInbound(inboundId, "ANSWERED", "partner_news");
            void took.catch((err) => console.error("[partner-news] reply failed:", err));
            continue;
          }
        }
        // "news" from the boss in private, or from staff in Innovations: the latest
        // aviation news now. Any other group: ordinary chat (TDIS, 2026-12-28).
        if (isNewsCommand(said?.conversation || said?.extendedTextMessage?.text || "")) {
          const key = m.key as typeof m.key & { senderPn?: string; remoteJidAlt?: string };
          if (aviationNews.answers(chatId, [m.key.remoteJid, key.senderPn, key.remoteJidAlt])) {
            markInbound(inboundId, "ANSWERED", "aviation_news");
            void aviationNews.asked(chatId).catch((err) => console.error("[aviation-news] reply failed:", err));
            continue;
          }
        }
      }

      // The payment confirmation group: numbers confirm payments, and nothing
      // posted there is a slip to thank for.
      if (paymentConfirmations.isGroup(chatId)) {
        const said = normalizeMessageContent(m.message);
        const text = said?.conversation || said?.extendedTextMessage?.text || "";
        if (/^\D{0,12}\d/.test(text.trim())) {
          const quotedId = said?.extendedTextMessage?.contextInfo?.quotedMessage ? said.extendedTextMessage.contextInfo.stanzaId ?? null : null;
          // Not awaited: the replies are spaced out, and other chats shouldn't wait.
          void paymentConfirmations.answer(text, quotedId).then((answered) => markInbound(inboundId, answered ? "ANSWERED" : "IGNORED", answered ? "payment_confirmation" : "payment_group_chatter"));
          continue;
        }
        if (said?.imageMessage || said?.documentMessage) {
          markInbound(inboundId, "IGNORED", "payment_group_file");
          continue;
        }
      }
      if (!isGroup && m.pushName) privateChatNames.set(chatId, m.pushName);

      // "refund" anywhere in this message, its caption or the message it
      // replies to: no thank-you for a payment slip in this chat.
      {
        const said = normalizeMessageContent(m.message);
        const replied =
          said?.extendedTextMessage?.contextInfo?.quotedMessage ??
          said?.imageMessage?.contextInfo?.quotedMessage ??
          said?.documentMessage?.contextInfo?.quotedMessage;
        paymentSlips.heard(
          chatId,
          [said, normalizeMessageContent(replied ?? undefined)]
            .map((c) => c?.conversation || c?.extendedTextMessage?.text || c?.imageMessage?.caption || c?.documentMessage?.caption || "")
            .join(" ")
        );
      }

      // "draft ..." in one of the staff groups above: an airline mail to
      // copy. Only the booking desk's number, so two numbers never both answer.
      if (deskOn() && isGroup) {
        const said = normalizeMessageContent(m.message);
        const text = said?.conversation || said?.extendedTextMessage?.text || said?.imageMessage?.caption || said?.documentMessage?.caption || "";
        if (isSetMailGroup(text) || (isDraftRequest(text) && [TICKETERS_GROUP, mailGroup.get(), controlRoom.get() ?? CONTROL_ROOM_GROUP].includes(chatId))) {
          if (isPaused("GENERAL")) {
            markInbound(inboundId, "DEFERRED", "paused_general");
            continue;
          }
          const info = (said?.extendedTextMessage ?? said?.imageMessage ?? said?.documentMessage)?.contextInfo;
          const quoted = normalizeMessageContent(info?.quotedMessage ?? undefined);
          const own = said?.imageMessage || said?.documentMessage ? said : null;
          const withTicket = own ?? (quoted?.imageMessage || quoted?.documentMessage ? quoted : null);
          const ticket = async (): Promise<string | null> => {
            const media = withTicket?.imageMessage ?? withTicket?.documentMessage;
            if (!withTicket || !media) return null;
            const from = own ? m.key : { remoteJid: chatId, id: info?.stanzaId ?? undefined, participant: info?.participant ?? undefined };
            const buffer = (await downloadMediaMessage({ key: from, message: withTicket } as never, "buffer", {})) as Buffer;
            const pdf = /pdf/i.test(media.mimetype ?? "");
            const image = pdf ? (await pdfToPngPages(buffer, 1))[0] : buffer;
            return image ? `data:${pdf ? "image/png" : media.mimetype || "image/jpeg"};base64,${image.toString("base64")}` : null;
          };
          markInbound(inboundId, "ANSWERED", "mail_draft");
          const sendText = (to: string, reply: string) => gateway.send(to, { kind: "text", text: reply }, { workflow: "GENERAL", inReplyToId: m.key.id ?? null, quick: true });
          if (isSetMailGroup(text)) {
            const key = m.key as typeof m.key & { senderPn?: string; participantPn?: string };
            const ok = mailGroup.set(chatId, [m.key.remoteJid, m.key.participant, key.senderPn, key.participantPn]);
            void sendText(chatId, ok ? "✅ This group is now the TDIS mail group." : "Only the admin number can set the mail group.").catch((err) => console.error("[mail-group] reply failed:", err));
            continue;
          }
          // Not awaited: reading a ticket takes a while, and other chats shouldn't wait.
          void answerDraft(
            { chatId, text, quotedText: withoutTimeLimit(quoted?.conversation || quoted?.extendedTextMessage?.text || quoted?.imageMessage?.caption || quoted?.documentMessage?.caption || ""), ticket },
            { sendText, tellControlRoom: (note) => sendText(controlRoom.get() ?? CONTROL_ROOM_GROUP, note) },
            (input) => fetchDraft(MAIN_APP_URL, input)
          );
          continue;
        }
      }

      // "x decode" replying to flight lines from the booking system: written the
      // way a passenger understands (TDIS, 2026-12-28). The desk's number only.
      if (deskOn()) {
        const said = normalizeMessageContent(m.message);
        const text = said?.conversation || said?.extendedTextMessage?.text || said?.imageMessage?.caption || said?.documentMessage?.caption || "";
        if (isDecodeCommand(text)) {
          if (isPaused("GENERAL")) {
            markInbound(inboundId, "DEFERRED", "paused_general");
            continue;
          }
          const info = (said?.extendedTextMessage ?? said?.imageMessage ?? said?.documentMessage)?.contextInfo;
          const quoted = normalizeMessageContent(info?.quotedMessage ?? undefined);
          const lines = quoted?.conversation || quoted?.extendedTextMessage?.text || quoted?.imageMessage?.caption || quoted?.documentMessage?.caption || "";
          markInbound(inboundId, "ANSWERED", "decode");
          // The picture with the command as its caption, else the one it replies
          // to, else (no reply) the last one sent in this chat.
          const own = said?.imageMessage || said?.documentMessage ? said : null;
          const from = own ?? (quoted?.imageMessage || quoted?.documentMessage ? quoted : null);
          const last = !from && !quoted ? getLastImage(chatId) : null;
          const answer = async (): Promise<string> => {
            if ((!from && !last) || hasFlightLines(text, lines)) return decodeReply(text, lines);
            await sender.setTyping(chatId);
            let image = last?.buffer ?? null;
            let mime = last?.mimeType || "image/jpeg";
            if (from) {
              const media = from.imageMessage ?? from.documentMessage;
              const key = own ? m.key : { remoteJid: chatId, id: info?.stanzaId ?? undefined, participant: info?.participant ?? undefined };
              const file = (await downloadMediaMessage({ key, message: from } as never, "buffer", {})) as Buffer;
              const pdf = /pdf/i.test(media?.mimetype ?? "");
              image = pdf ? (await pdfToPngPages(file, 1))[0] ?? null : file;
              mime = pdf ? "image/png" : media?.mimetype || "image/jpeg";
            }
            if (!image) throw new Error("the picture couldn't be opened");
            const read = await fetchPictureLines(MAIN_APP_URL, `data:${mime};base64,${image.toString("base64")}`);
            console.log(`[decode] picture in ${chatId}: ${read.flights.length} of ${read.flightRows} flight(s), ${read.prices.length} price(s)`);
            return decodePicture(read, text, lines);
          };
          // Not awaited: reading a picture takes a while, and other chats shouldn't wait.
          // A picture that can't be read is told to the control room, not the group.
          void answer()
            .then((reply) => gateway.send(chatId, { kind: "text", text: reply }, { workflow: "GENERAL", inReplyToId: inboundId }))
            .catch(async (err) => {
              console.error("[decode] failed:", err);
              markInbound(inboundId, "FAILED", "decode_failed");
              await sender.reportReadFailure("picture", m.pushName ?? null, err instanceof Error ? err.message : String(err));
            });
          continue;
        }
      }

      // Issued tickets: a picture or PDF in any group or private chat is read
      // quietly and, if it is the issued ticket of a hold the desk made in any
      // chat, recorded. Runs alongside whatever else handles the message.
      if (deskOn()) {
        const media = normalizeMessageContent(m.message);
        const doc = media?.documentMessage;
        const kind = media?.imageMessage ? "image" : doc && /pdf/i.test(doc.mimetype ?? doc.fileName ?? "") ? "pdf" : null;
        if (media && kind) {
          void checkIssuedTicket(
            chatId,
            m.key.id ?? null,
            { kind, mimeType: (kind === "image" ? media.imageMessage?.mimetype : doc?.mimetype) || "image/jpeg" },
            () => downloadMediaMessage({ ...m, message: media } as never, "buffer", {}).catch(() => null) as Promise<Buffer | null>,
            ticketNews
          ).catch((err) => console.error(`[issued-ticket] failed for ${chatId}:`, err));
        }
      }

      // Booking desk ("B ..." requests, the control room). On only where
      // BOOKING_DESK=on; any other number leaves "B ..." messages alone so
      // two bots in one group don't both answer.
      {
        const content = normalizeMessageContent(m.message);
        // "R ..." written as the ticket picture's own caption (TDIS, 2026-12-23): that picture.
        const caption = content?.imageMessage?.caption || content?.documentMessage?.caption || "";
        const captioned = isRescheduleTrigger(caption) ? content : null;
        // A quote's cabin names are in special fonts: plain again when tagged or copied back (2026-12-30).
        const deskText = plainLetters(content?.conversation || content?.extendedTextMessage?.text || (captioned ? caption : ""));
        const contextInfo = content?.extendedTextMessage?.contextInfo;
        const quotedText = plainLetters(
          contextInfo?.quotedMessage?.conversation ||
            contextInfo?.quotedMessage?.extendedTextMessage?.text ||
            contextInfo?.quotedMessage?.imageMessage?.caption ||
            contextInfo?.quotedMessage?.documentMessage?.caption ||
            ""
        );
        // "R ..." sent on its own right after a ticket picture (not as a reply):
        // it means that picture (TDIS, 2026-12-13).
        const lastTicket = isRescheduleTrigger(deskText) && !contextInfo?.quotedMessage && !captioned ? getLastImage(chatId) : null;
        if (deskOn() && !isGroup && isRescheduleTrigger(deskText) && !contextInfo?.quotedMessage && !lastTicket && !captioned) {
          workflow = "BOOKING";
          markInbound(inboundId, "ANSWERED", "reschedule_needs_ticket");
          await sender.sendText(chatId, replyText("desk.r_needs_ticket"));
          continue;
        }
        if (deskOn() && deskText.trim()) {
          workflow = "BOOKING";
          const key = m.key as typeof m.key & { senderPn?: string; participantPn?: string; participantAlt?: string; senderLid?: string; participantLid?: string };
          const handled = await bookingDesk
            .handle({
              chatId,
              isGroup,
              senderId: (isGroup ? m.key.participant : chatId) ?? chatId,
              senderIds: [m.key.remoteJid, m.key.participant, key.senderPn, key.participantPn, key.participantAlt, key.participantLid, key.senderLid],
              senderName: m.pushName ?? null,
              messageId: m.key.id ?? null,
              text: deskText,
              quoted: contextInfo?.quotedMessage ? { messageId: contextInfo.stanzaId ?? null, text: quotedText, senderId: contextInfo.participant ?? null } : lastTicket || captioned ? { messageId: null, text: "" } : null,
              // The ticket picture/PDF an "open tkt" replies to.
              quotedMedia:
                contextInfo?.quotedMessage?.imageMessage || contextInfo?.quotedMessage?.documentMessage
                  ? async () => {
                      const q = contextInfo.quotedMessage!;
                      const buffer = await downloadMediaMessage(
                        { key: { remoteJid: chatId, id: contextInfo.stanzaId ?? undefined, participant: contextInfo.participant ?? undefined }, message: q } as never,
                        "buffer",
                        {}
                      ).catch(() => null);
                      const mimeType = q.imageMessage?.mimetype || q.documentMessage?.mimetype || "image/jpeg";
                      return buffer ? { buffer: buffer as Buffer, mimeType } : null;
                    }
                  : captioned
                    ? async () => {
                        const buffer = await downloadMediaMessage({ ...m, message: captioned } as never, "buffer", {}).catch(() => null);
                        const mimeType = captioned.imageMessage?.mimetype || captioned.documentMessage?.mimetype || "image/jpeg";
                        return buffer ? { buffer: buffer as Buffer, mimeType } : null;
                      }
                    : lastTicket
                      ? async () => lastTicket
                      : null,
            })
            .catch((err) => {
              console.error(`[booking-desk] failed for ${chatId}:`, err);
              return true;
            });
          if (handled) continue;
          workflow = "GENERAL";
        } else if (
          isBookingTrigger(deskText) ||
          isMonitorTrigger(deskText) ||
          (isBareMonitorTrigger(deskText) && quotedText.trim()) ||
          isOpenTicketTrigger(deskText) ||
          (isRebookTrigger(deskText) && contextInfo?.quotedMessage) ||
          (isRescheduleTrigger(deskText) && (contextInfo?.quotedMessage || captioned)) ||
          (isBareTrigger(deskText) && quotedText.trim()) ||
          (isCancelCommand(deskText) && contextInfo?.quotedMessage && (isBookingTrigger(quotedText) || isBareTrigger(quotedText) || /^\s*c\b/i.test(deskText)))
        ) {
          markInbound(inboundId, "IGNORED", "booking_desk_elsewhere");
          continue;
        }
      }
      // Same for a single paused workflow, checked once the message has
      // been routed to it (below).
      const deferredFor = (w: Workflow): boolean => {
        if (!isPaused(w)) return false;
        markInbound(inboundId, "DEFERRED", `paused_${w.toLowerCase()}`);
        return true;
      };


      // Search-only number: flight searches plus ID / ticket extraction from
      // images (same as the main bot). No deposit tracking, balance updates
      // or the rest of the full assistant.
      if (SEARCH_ONLY_MODE) {
        workflow = "FLIGHT_SEARCH";
        // Unwrap disappearing-message / view-once / edited wrappers — in a
        // group with disappearing messages on, the text sits inside
        // ephemeralMessage.message and was being missed.
        const content = normalizeMessageContent(m.message);
        const raw = plainLetters(content?.conversation || content?.extendedTextMessage?.text || content?.imageMessage?.caption || content?.documentMessage?.caption || "");
        console.log(
          `[search-only] ${isGroup ? "group" : "private"} message (${content ? Object.keys(content).join(",") : "empty"}) len=${raw.length}`
        );
        // A file sent as a document: PDFs are rendered page by page; a photo
        // sent "as document" is read like any other photo.
        const doc = content?.documentMessage;
        const docMime = doc?.mimetype ?? "";
        if (doc && (docMime === "application/pdf" || docMime.startsWith("image/"))) {
          workflow = "OCR";
          if (!featureOn("DOCUMENTS")) {
            markInbound(inboundId, "IGNORED", "documents_off_for_this_number");
            continue;
          }
          if (deferredFor("OCR")) continue;
          const buffer = await downloadMediaMessage({ ...m, message: content } as never, "buffer", {}).catch((err) => {
            console.error(`[search-only] document download failed for ${chatId}:`, err);
            return null;
          });
          if (buffer) {
            const hasExplicitCommand = isExtractCommand(doc.caption ?? "");
            const task =
              docMime === "application/pdf"
                ? handleIncomingPdf({ chatId, isGroup, senderName: m.pushName ?? null, buffer, hasExplicitCommand, onPaymentSlip: (payment) => paymentSlips.slip(chatId, payment && { ...payment, slip: slipRef(m, content) }, postedAt(m)) }, sender)
                : handleIncomingImage(
                    {
                      chatId,
                      isGroup,
                      senderName: m.pushName ?? null,
                      buffer,
                      mimeType: docMime,
                      source: "FILE_IMAGE",
                      onPaymentSlip: (payment) => paymentSlips.slip(chatId, payment && { ...payment, slip: slipRef(m, content) }, postedAt(m)),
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
          workflow = "OCR";
          if (!featureOn("DOCUMENTS")) {
            // Not read on this number, but kept for an "R" sent right after it.
            if (deskOn()) {
              const pic = await downloadMediaMessage({ ...m, message: content } as never, "buffer", {}).catch(() => null);
              if (pic) setLastImage(chatId, pic as Buffer, content.imageMessage.mimetype || "image/jpeg");
            }
            markInbound(inboundId, "IGNORED", "documents_off_for_this_number");
            continue;
          }
          if (deferredFor("OCR")) continue;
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
                onPaymentSlip: (payment) => paymentSlips.slip(chatId, payment && { ...payment, slip: slipRef(m, content) }, postedAt(m)),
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
          if (!featureOn("DOCUMENTS")) {
            markInbound(inboundId, "IGNORED", "documents_off_for_this_number");
            continue;
          }
          if (deferredFor("OCR")) continue;
          workflow = "OCR";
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
            .sendText(chatId, replyText("alerts.first_contact"))
            .catch((err) => console.error("[ops-alerts] test alert reply failed:", err));
          continue;
        }
        // "alerts on" from the admin in a private chat: alerts go to this chat.
        if (!isGroup && isAlertsOnCommand(raw)) {
          const result = registerAlertChat(chatId, senderIds);
          const text =
            result === "ok"
              ? replyText("alerts.on")
              : result === "off"
                ? replyText("alerts.not_set_up")
                : replyText("alerts.not_admin");
          await sender.sendText(chatId, text).catch((err) => console.error("[ops-alerts] alerts-on reply failed:", err));
          continue;
        }
        if (!raw.trim()) {
          markInbound(inboundId, "IGNORED", "not_text");
          continue;
        }
        // "bal update" in the deposit group (TDIS, 2026-12-22): the four Crane
        // portals' balances, whatever the number's other switches.
        if (isGroup && chatId === DEPOSIT_GROUP && isBalanceUpdateRequest(raw) && bookingDeskApi.craneBalanceUpdate) {
          workflow = "BALANCE";
          markInbound(inboundId, "ANSWERED", "balance_update");
          await sender.sendText(chatId, "Copy");
          // The connector sends the message to this chat itself once every
          // airline is read (TDIS, 2026-12-23); text back only from an older connector.
          void bookingDeskApi
            .craneBalanceUpdate(chatId, CHANNEL_ID)
            .then((text) => (text ? sender.sendText(chatId, text) : undefined))
            .catch((err) => {
              console.error("[balance-update] failed:", err);
              return sender.sendText(chatId, "Balance update failed, please try again in a few minutes.");
            });
          continue;
        }
        if (!featureOn("QUOTES")) {
          markInbound(inboundId, "IGNORED", "quotes_off_for_this_number");
          continue;
        }
        if (deferredFor("FLIGHT_SEARCH")) continue;
        const searchText = isGroup
          ? normalizeNativeBotMention(raw, content?.extendedTextMessage?.contextInfo?.mentionedJid, sock.user)
          : raw;
        const replyTo = content?.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedText = plainLetters(replyTo?.conversation || replyTo?.extendedTextMessage?.text || replyTo?.imageMessage?.caption || "");
        await handleSearchOnlyMessage(
          { chatId, isGroup, senderName: m.pushName ?? null, text: searchText, quotedText, senderId: (isGroup ? m.key.participant : chatId) ?? chatId },
          sender
        ).catch((err) =>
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
        workflow = "OCR";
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

      const rawText = plainLetters(m.message.conversation || m.message.extendedTextMessage?.text || "");
      if (!rawText.trim()) {
        // non-text, non-image message (audio, PDFs, etc.) — not handled yet
        markInbound(inboundId, "IGNORED", "unsupported_type");
        continue;
      }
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
        workflow = "DEPOSIT";
        if (deferredFor("DEPOSIT")) continue;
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
        workflow = "BALANCE";
        markInbound(inboundId, "FILTERED", "handled_silently");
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
          workflow = "OCR";
          if (deferredFor("OCR")) continue;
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
