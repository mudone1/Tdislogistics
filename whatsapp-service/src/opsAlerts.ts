import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// WhatsApp alerts to the admin about the search service (connector-service):
// restarted (crash or deploy), not answering, memory nearly full, or
// searches queuing. Sent to OPS_ALERT_NUMBER (digits, e.g. 2348012345678);
// off when that is not set.

interface ConnectorStats {
  bootId: string;
  startedAt: string;
  memory: { usedBytes: number; limitBytes: number } | null;
  browserQueue: { running: number; waiting: number; maxSlots: number };
  cachedSearches: number;
  runningSearches: number;
}

const CHECK_EVERY_MS = 60_000;
const DOWN_AFTER_FAILURES = 3; // 3 minutes without an answer
const MEMORY_ALERT_SHARE = 0.8;
const REPEAT_ALERT_MS = 30 * 60_000; // memory / queue alerts at most every 30 min
const QUEUE_ALERT_WAITING = 4;

function statsUrl(): string | null {
  if (process.env.CONNECTOR_STATS_URL) return process.env.CONNECTOR_STATS_URL;
  const domain = process.env.RAILWAY_SERVICE_CONNECTOR_SERVICE_URL;
  return domain ? `https://${domain}/internal/stats` : null;
}

export function alertNumber(): string | null {
  const digits = (process.env.OPS_ALERT_NUMBER ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits : null;
}

export function alertChatId(): string | null {
  const digits = alertNumber();
  return digits ? `${digits}@s.whatsapp.net` : null;
}

// WhatsApp refuses a first message from this bot to a bare number
// ("bad-request", 2026-12-10; the WhatsApp library predates WhatsApp's new
// account ids). So the admin sends the bot "alerts on" in a private chat
// once, and alerts go to that chat, which works like any reply. Saved next
// to the WhatsApp login so it survives restarts.
const REGISTERED_CHAT_FILE = join(process.env.AUTH_DIR || "auth_info", "ops-alert-chat.txt");

function registeredChat(): string | null {
  try {
    return readFileSync(REGISTERED_CHAT_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}

export const isAlertsOnCommand = (text: string) => /^alerts?\s+on[.!]?$/i.test(text.trim());

// "alerts on" counts only from the alert number: checked against every id
// WhatsApp gives for the sender. When none of them shows a phone number
// (a privacy id only), it is accepted only while no chat is saved yet, or
// from the chat already saved.
export function registerAlertChat(chatId: string, senderIds: (string | null | undefined)[]): "ok" | "not-admin" | "off" {
  const number = alertNumber();
  if (!number) return "off";
  const numbers = senderIds.filter((id): id is string => !!id && /@s\.whatsapp\.net$/.test(id)).map((id) => id.split(/[:@]/)[0]);
  const saved = registeredChat();
  const allowed = numbers.length > 0 ? numbers.includes(number) : !saved || saved === chatId;
  if (!allowed) return "not-admin";
  mkdirSync(dirname(REGISTERED_CHAT_FILE), { recursive: true });
  writeFileSync(REGISTERED_CHAT_FILE, chatId);
  console.log("[ops-alerts] alert chat saved");
  return "ok";
}

const alertTarget = () => registeredChat() ?? alertChatId();

// A private message from the alert number in a chat not saved yet: save it
// (WhatsApp often sends it under a privacy id, with the number alongside in
// senderPn). Returns true when it was just saved.
export function saveAdminChatIfNew(chatId: string, senderIds: (string | null | undefined)[]): boolean {
  const number = alertNumber();
  if (!number || registeredChat() === chatId) return false;
  const isAdmin = senderIds.some((id) => !!id && /@s\.whatsapp\.net$/.test(id) && id.split(/[:@]/)[0] === number);
  return isAdmin && registerAlertChat(chatId, senderIds) === "ok";
}

let started = false;

export function startOpsAlerts(send: (chatId: string, text: string) => Promise<void>): void {
  const chatId = alertTarget();
  const url = statsUrl();
  if (started) return;
  started = true;
  if (!chatId || !url) {
    console.log(`[ops-alerts] off (${!chatId ? "OPS_ALERT_NUMBER not set" : "no connector URL"})`);
    return;
  }
  console.log(`[ops-alerts] watching ${url}`);

  let bootId: string | null = null;
  let failures = 0;
  let down = false;
  let lastMemoryAlert = 0;
  let lastQueueAlert = 0;

  const alert = (text: string) =>
    send(alertTarget() ?? chatId, `⚠️ TDIS bot alert\n${text}`).catch((err) => console.error("[ops-alerts] send failed:", err));

  const check = async () => {
    let stats: ConnectorStats;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      stats = (await res.json()) as ConnectorStats;
    } catch (err) {
      failures++;
      console.warn(`[ops-alerts] stats check failed (${failures}):`, err instanceof Error ? err.message : err);
      if (failures >= DOWN_AFTER_FAILURES && !down) {
        down = true;
        await alert("The flight search service is not responding (3+ minutes). Searches will fail until it is back.");
      }
      return;
    }
    failures = 0;
    if (down) {
      down = false;
      await alert("The flight search service is answering again.");
    }

    if (bootId && stats.bootId !== bootId) {
      await alert(
        `The flight search service restarted at ${new Date(stats.startedAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })} (a crash, or a new deploy). Searches running at that moment failed.`
      );
    }
    bootId = stats.bootId;

    const now = Date.now();
    if (stats.memory && stats.memory.usedBytes / stats.memory.limitBytes >= MEMORY_ALERT_SHARE && now - lastMemoryAlert > REPEAT_ALERT_MS) {
      lastMemoryAlert = now;
      const gb = (b: number) => (b / 1024 ** 3).toFixed(2);
      await alert(
        `The flight search service is using ${gb(stats.memory.usedBytes)} of ${gb(stats.memory.limitBytes)} GB memory. New searches are being held back until memory frees up.`
      );
    }
    if (stats.browserQueue.waiting >= QUEUE_ALERT_WAITING && now - lastQueueAlert > REPEAT_ALERT_MS) {
      lastQueueAlert = now;
      await alert(
        `${stats.browserQueue.waiting} airline searches are queuing (${stats.browserQueue.running} running). Replies are slower than usual; more memory would let more run at once.`
      );
    }
  };

  // One-off test message after a deploy with OPS_ALERT_TEST=1.
  if (process.env.OPS_ALERT_TEST === "1") {
    send(
      chatId,
      "✅ TDIS bot alerts are on. This is a test: you will get messages like this when the flight search service restarts, stops answering, runs low on memory or has searches queuing."
    )
      .then(() => console.log("[ops-alerts] test alert sent"))
      .catch((err) => console.error("[ops-alerts] test alert failed:", err));
  }
  check().catch(() => {});
  setInterval(() => check().catch((err) => console.error("[ops-alerts] check failed:", err)), CHECK_EVERY_MS).unref();
}
