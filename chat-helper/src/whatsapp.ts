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
  type WAMessage,
  type proto,
} from "@whiskeysockets/baileys";
import P from "pino";
import { providers } from "./ai";
import { draftReplies } from "./drafter";
import { ChatHelper, isSendWord } from "./helper";
import { idPair, isOwnChat, ownChatId } from "./ids";
import { Store } from "./store";
import { todaysHeadlines } from "./trends";

// Links to the owner's personal WhatsApp as one more linked device. It reads
// private chats, never groups, and writes only to the owner's own chat, except
// for a draft the owner answers with "send".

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

async function connected(): Promise<Socket> {
  for (let tries = 0; status !== "open" || !live?.user; tries++) {
    if (tries >= 60) throw new Error("WhatsApp is not connected");
    await sleep(2_000);
  }
  return live;
}

/** Takes no recipient: it is always the owner. */
async function toOwner(text: string, label?: string): Promise<string | null> {
  const sock = await connected();
  const me = ownChatId(sock.user!);
  // The label is shown as the quoted line above the draft, so copying the
  // message copies only the draft.
  const quoted = label
    ? ({ key: { remoteJid: me, fromMe: true, id: `3EB0${randomBytes(9).toString("hex").toUpperCase()}` }, message: { conversation: label } } as WAMessage)
    : undefined;
  const result = await sock.sendMessage(me, { text, linkPreview: null }, quoted ? { quoted } : undefined);
  if (result?.key.id && result.message) remember(result.key.id, result.message);
  await sleep(SEND_GAP_MS);
  return result?.key.id ?? null;
}

/** For ChatHelper.sendDraft only. Never waits to reconnect: a late message could surprise the owner. */
async function toPerson(chat: string, text: string): Promise<string | null> {
  if (!isPrivate(chat)) throw new Error("not a private chat");
  if (status !== "open" || !live) throw new Error("WhatsApp is not connected");
  const result = await live.sendMessage(chat, { text, linkPreview: null });
  if (result?.key.id && result.message) remember(result.key.id, result.message);
  return result?.key.id ?? null;
}

const ai = providers();
export const helper = new ChatHelper(store, { toOwner, toPerson, draft: (r) => draftReplies(ai, r), headlines: () => todaysHeadlines() });

export function textOf(message: proto.IMessage | null | undefined): string {
  const c = normalizeMessageContent(message ?? undefined);
  return (c?.conversation || c?.extendedTextMessage?.text || c?.imageMessage?.caption || c?.videoMessage?.caption || c?.documentMessage?.caption || "").trim();
}

const timeOf = (m: WAMessage) => Number(m.messageTimestamp ?? 0) * 1000 || Date.now();

function onMessage(sock: Socket, m: WAMessage): void {
  const jid = m.key.remoteJid;
  const id = m.key.id;
  if (!jid || !id || !isPrivate(jid) || sent.has(id)) return;
  if (!m.message) {
    console.warn("[whatsapp] a private message could not be opened; WhatsApp was asked to send it again");
    return;
  }
  const chat = jidNormalizedUser(jid);
  const text = textOf(m.message);

  const alt = m.key.remoteJidAlt;
  if (isOwnChat(sock.user ?? {}, OWNER, jid, m.key.fromMe ? null : alt)) {
    if (!m.key.fromMe || !text || Date.now() - timeOf(m) > 10 * 60_000) return;
    const repliedTo = normalizeMessageContent(m.message)?.extendedTextMessage?.contextInfo?.stanzaId ?? null;
    const answer = isSendWord(text) ? helper.sendDraft(repliedTo) : helper.command(text);
    if (answer) {
      Promise.resolve(answer)
        .then((a) => toOwner(a))
        .then(() => console.log("[own chat] command answered"))
        .catch((err) => console.error("[own chat] command answer failed:", err instanceof Error ? err.message : err));
    }
    return;
  }

  if (!m.key.fromMe) {
    const pair = idPair(jid, alt);
    if (pair) store.link(pair.lid, pair.phone);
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

function nameContacts(contacts: { id?: string; name?: string; notify?: string; lid?: string; phoneNumber?: string }[]): void {
  for (const c of contacts) {
    if (!c.id || !isPrivate(c.id)) continue;
    const id = jidNormalizedUser(c.id);
    const pair = idPair(id, c.lid) ?? idPair(id, c.phoneNumber) ?? idPair(c.lid, c.phoneNumber);
    if (pair) store.link(pair.lid, pair.phone);
    if (c.name) store.name(id, c.name);
    else if (c.notify) store.name(id, c.notify, true);
  }
}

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
    getMessage: async (key) => (key.id ? sent.get(key.id) : undefined),
  });
  live = sock;

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("contacts.upsert", nameContacts);
  sock.ev.on("contacts.update", nameContacts);
  sock.ev.on("lid-mapping.update", ({ lid, pn }) => store.link(jidNormalizedUser(lid), jidNormalizedUser(pn)));

  // Recent chats, given once when the phone is linked: background only.
  sock.ev.on("messaging-history.set", ({ contacts, messages, lidPnMappings }) => {
    for (const { lid, pn } of lidPnMappings ?? []) store.link(jidNormalizedUser(lid), jidNormalizedUser(pn));
    nameContacts(contacts);
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      const text = textOf(m.message);
      if (!jid || !m.key.id || !text || !isPrivate(jid) || isOwnChat(sock.user ?? {}, OWNER, jid)) continue;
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
