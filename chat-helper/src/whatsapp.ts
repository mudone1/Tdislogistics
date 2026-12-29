import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  jidNormalizedUser,
  normalizeMessageContent,
  useMultiFileAuthState,
  type CacheStore,
  type WAMessage,
  type proto,
} from "@whiskeysockets/baileys";
import P from "pino";
import { providers } from "./ai";
import { draftReplies } from "./drafter";
import { ChatHelper } from "./helper";
import { Store } from "./store";
import { todaysHeadlines } from "./trends";

// Links to the owner's personal WhatsApp as one more linked device. It reads
// private chats, never groups, and writes only to the owner's own chat.

const DATA_DIR = process.env.DATA_DIR || "data";
const LOGIN_DIR = join(DATA_DIR, "login");
const OWNER = (process.env.OWNER_NUMBER ?? "").replace(/\D/g, "");
const SEND_GAP_MS = 1_200;

type Socket = ReturnType<typeof makeWASocket>;
let live: Socket | null = null;
let qrNow: string | null = null;
let status: "connecting" | "open" | "closed" = "connecting";
export const connection = () => ({ qr: qrNow, status });

export const store = new Store(join(DATA_DIR, "chats.json"));

// What this service sent, so its own drafts aren't read back as commands and
// WhatsApp can ask for one again.
const sent = new Map<string, proto.IMessage>();
function remember(id: string, message: proto.IMessage): void {
  sent.set(id, message);
  if (sent.size > 300) sent.delete(sent.keys().next().value!);
}

const isPrivate = (jid: string) => /@(s\.whatsapp\.net|lid)$/.test(jid);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isOwnChat(sock: Socket, jid: string): boolean {
  const own = [sock.user?.id, sock.user?.lid].filter((j): j is string => !!j).map((j) => jidNormalizedUser(j));
  return own.includes(jidNormalizedUser(jid));
}

/** The only send in this service. It takes no recipient: it is always the owner. */
async function toOwner(text: string, label?: string): Promise<void> {
  for (let tries = 0; status !== "open" || !live?.user; tries++) {
    if (tries >= 60) throw new Error("WhatsApp is not connected");
    await sleep(2_000);
  }
  const me = jidNormalizedUser(live.user.id);
  // The label is shown as the quoted line above the draft, so copying the
  // message copies only the draft.
  const quoted = label
    ? ({ key: { remoteJid: me, fromMe: true, id: `3EB0${randomBytes(9).toString("hex").toUpperCase()}` }, message: { conversation: label } } as WAMessage)
    : undefined;
  const result = await live.sendMessage(me, { text, linkPreview: null }, quoted ? { quoted } : undefined);
  if (result?.key.id && result.message) remember(result.key.id, result.message);
  await sleep(SEND_GAP_MS);
}

const ai = providers();
export const helper = new ChatHelper(store, { toOwner, draft: (r) => draftReplies(ai, r), headlines: () => todaysHeadlines() });

export function textOf(message: proto.IMessage | null | undefined): string {
  const c = normalizeMessageContent(message ?? undefined);
  return (c?.conversation || c?.extendedTextMessage?.text || c?.imageMessage?.caption || c?.videoMessage?.caption || c?.documentMessage?.caption || "").trim();
}

const timeOf = (m: WAMessage) => Number(m.messageTimestamp ?? 0) * 1000 || Date.now();

function onMessage(sock: Socket, m: WAMessage): void {
  const jid = m.key.remoteJid;
  const id = m.key.id;
  if (!jid || !id || !m.message || !isPrivate(jid) || sent.has(id)) return;
  const chat = jidNormalizedUser(jid);
  const text = textOf(m.message);

  if (isOwnChat(sock, jid)) {
    const answer = m.key.fromMe && text && Date.now() - timeOf(m) < 10 * 60_000 ? helper.command(text) : null;
    if (answer) toOwner(answer).catch((err) => console.error("[whatsapp] command answer failed:", err instanceof Error ? err.message : err));
    return;
  }

  if (!m.key.fromMe) {
    const phone = (m.key as { senderPn?: string }).senderPn;
    if (phone && chat.endsWith("@lid")) store.link(chat, jidNormalizedUser(phone));
    if (m.pushName) store.name(chat, m.pushName, true);
  }
  // A voice note or picture sent by the owner is still an answer.
  if (m.key.fromMe) {
    const c = normalizeMessageContent(m.message);
    if (text || c?.audioMessage || c?.imageMessage || c?.videoMessage || c?.stickerMessage || c?.documentMessage) {
      helper.ownerWrote({ chat, id, text: text || "[sent a voice note, picture or file]", at: timeOf(m) });
    }
    return;
  }
  if (text) helper.received({ chat, id, text, at: timeOf(m) });
}

function nameContacts(contacts: { id?: string; name?: string; notify?: string; lid?: string; jid?: string }[]): void {
  for (const c of contacts) {
    if (!c.id || !isPrivate(c.id)) continue;
    const id = jidNormalizedUser(c.id);
    const lid = c.lid ? jidNormalizedUser(c.lid) : id.endsWith("@lid") ? id : null;
    const phone = c.jid ? jidNormalizedUser(c.jid) : id.endsWith("@s.whatsapp.net") ? id : null;
    if (lid && phone) store.link(lid, phone);
    if (c.name) store.name(id, c.name);
    else if (c.notify) store.name(id, c.notify, true);
  }
}

// See whatsapp-service/src/missedMessages.ts: go straight to the sender when a
// message can't be opened.
const skipAskingOwnPhone: CacheStore = { get: <T>() => true as T, set: () => {}, del: () => {}, flushAll: () => {} };

async function webVersion(): Promise<[number, number, number]> {
  const web = await fetchLatestWaWebVersion({});
  return (web.isLatest ? web.version : (await fetchLatestBaileysVersion()).version) as [number, number, number];
}

let retryMs = 2_000;
let retry: NodeJS.Timeout | null = null;
function reconnect(delay: number): void {
  if (retry) return;
  retry = setTimeout(() => {
    retry = null;
    connect().catch((err) => {
      console.error("[whatsapp] reconnect failed:", err instanceof Error ? err.message : err);
      retryMs = Math.min(retryMs * 2, 60_000);
      reconnect(retryMs);
    });
  }, delay);
}

export async function connect(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState(LOGIN_DIR);
  const sock = makeWASocket({
    version: await webVersion(),
    auth: state,
    logger: P({ level: "silent" }) as never,
    // Stay "offline", or the owner's phone stops ringing for new messages.
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldIgnoreJid: (jid) => !!jid && /@(g\.us|broadcast|newsletter)$/.test(jid),
    placeholderResendCache: skipAskingOwnPhone,
    getMessage: async (key) => (key.id ? sent.get(key.id) : undefined),
  });
  live = sock;

  // See whatsapp-service/src/statusAck.ts: unconfirmed Status posts get the
  // connection closed every 50 minutes.
  sock.ws.on("CB:status", (node: unknown) => {
    sock.sendMessageAck(node as never).catch(() => {});
  });

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("contacts.upsert", nameContacts);
  sock.ev.on("contacts.update", nameContacts);
  sock.ev.on("chats.phoneNumberShare", ({ lid, jid }) => store.link(jidNormalizedUser(lid), jidNormalizedUser(jid)));

  // Recent chats, given once when the phone is linked: background only.
  sock.ev.on("messaging-history.set", ({ contacts, messages }) => {
    nameContacts(contacts);
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      const text = textOf(m.message);
      if (!jid || !m.key.id || !text || !isPrivate(jid) || isOwnChat(sock, jid)) continue;
      store.add(jidNormalizedUser(jid), { id: m.key.id, me: !!m.key.fromMe, text, at: timeOf(m) });
    }
  });

  // "append" as well as "notify": messages kept while this was offline. The
  // store drops repeats and the helper drops old ones.
  sock.ev.on("messages.upsert", ({ messages }) => {
    for (const m of messages) {
      try {
        onMessage(sock, m);
      } catch (err) {
        console.error("[whatsapp] message not handled:", err instanceof Error ? err.message : err);
      }
    }
  });

  sock.ev.on("connection.update", ({ connection: state, lastDisconnect, qr }) => {
    if (sock !== live) return;
    if (qr) {
      qrNow = qr;
      status = "connecting";
    }
    if (state === "open") {
      const number = jidNormalizedUser(sock.user?.id ?? "").split("@")[0];
      if (number !== OWNER) {
        console.error("[whatsapp] a number other than OWNER_NUMBER was linked — unlinking it");
        sock.logout().catch(() => {});
        return;
      }
      qrNow = null;
      status = "open";
      retryMs = 2_000;
      console.log("[whatsapp] connected");
    } else if (state === "close") {
      status = "closed";
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      console.log(`[whatsapp] connection closed (${code ?? "unknown"})`);
      if (code === DisconnectReason.loggedOut) {
        rmSync(LOGIN_DIR, { recursive: true, force: true });
        store.forgetChats();
        reconnect(5_000);
      } else if (code === DisconnectReason.restartRequired) {
        reconnect(0); // right after a QR scan the phone waits only seconds
      } else {
        reconnect(retryMs);
        retryMs = Math.min(retryMs * 2, 60_000);
      }
    }
  });
}

export const ownerSet = () => OWNER.length >= 10;
