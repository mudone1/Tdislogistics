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

export function alertChatId(): string | null {
  const digits = (process.env.OPS_ALERT_NUMBER ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? `${digits}@s.whatsapp.net` : null;
}

let started = false;

export function startOpsAlerts(send: (chatId: string, text: string) => Promise<void>): void {
  const chatId = alertChatId();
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
    send(chatId, `⚠️ TDIS bot alert\n${text}`).catch((err) => console.error("[ops-alerts] send failed:", err));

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
