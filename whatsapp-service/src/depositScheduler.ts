import cron from "node-cron";
import { isPaused, opsEvent } from "./monitoring";
import type { Workflow } from "./monitoring/types";
import { getDepositReport, triggerBalanceUpdate, getBalanceUpdateStatus, type BalanceUpdateStatus } from "./assistantClient";
import { bookingDeskApi } from "./bookingDeskApi";
import { salesReportMessages } from "./dailyReport";

// Air Peace, Aero, Ibom and Arik's sales records for the day before, from
// their portals' MCO files, to the deposit group at 00:15 (TDIS, 2026-12-22).
const SALES_REPORT_CRON = "15 0 * * *";

const REPORT_CRON = "30 0 * * *";
// Paused overnight — 6am through 10pm inclusive fires the hourly balance
// broadcast; 11pm-5am stays silent, per explicit product direction.
const HOURLY_BALANCE_CRON = "0 6-22 * * *";
const TIMEZONE = "Africa/Lagos";

// Same poll shape as balanceUpdatePoll.ts's manual "balance update"
// command — several airlines' Playwright syncs can run concurrently, but
// a slow/timed-out connector (XeJet has taken up to ~86s on a bad retry)
// shouldn't hold every other airline's numbers hostage indefinitely.
// Widened slightly beyond the manual command's own budget since this runs
// unattended — nobody's watching a "still working..." typing indicator to
// decide whether to wait longer.
const POLL_MS = 5000;
const MAX_POLL_ATTEMPTS = 24; // ~120s

function formatDateTime(date: Date): string {
  return date.toLocaleString("en-GB", {
    timeZone: TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

// Africa/Lagos is UTC+1 year-round (no DST) — safe way to get "yesterday"
// in Lagos local time as YYYY-MM-DD. The daily report fires just after
// midnight and must report on the day that JUST ENDED, not the day that
// just started (which has zero deposits by definition at 00:30am).
function yesterdayLagosDateISO(): string {
  const nowUtc = new Date();
  const lagosNow = new Date(nowUtc.getTime() + 60 * 60 * 1000);
  lagosNow.setUTCDate(lagosNow.getUTCDate() - 1);
  return lagosNow.toISOString().slice(0, 10);
}

function formatBalanceMessage(balances: BalanceUpdateStatus["balances"]): string {
  const header = `Balance update -(${formatDateTime(new Date())})`;
  const lines = balances.map((b, i, arr) => {
    const amount = Math.round(b.balance).toLocaleString();
    return `${b.displayName} - ${amount}${i === arr.length - 1 ? "." : ""}`;
  });
  if (lines.length === 0) return `${header}\nNo balance data available yet.`;
  return [header, ...lines].join("\n");
}

// Fires a real sync (same as the manual "balance update"/"bal update"
// WhatsApp command), then polls until every airline has synced more
// recently than the trigger instant or the poll budget runs out —
// whichever comes first — then returns whatever's freshest at that point.
async function getFreshBalances(): Promise<BalanceUpdateStatus["balances"]> {
  const { triggeredAt } = await triggerBalanceUpdate();
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const status = await getBalanceUpdateStatus(triggeredAt);
    if (status.ready) return status.balances;
    if (attempt === MAX_POLL_ATTEMPTS - 1) return status.balances; // last attempt — return whatever we have, even if not fully fresh
  }
  return [];
}

// Group chat(s) to post scheduled updates to — comma-separated JIDs.
function getTargetChatIds(): string[] {
  const raw = process.env.DEPOSIT_REPORT_CHAT_IDS || "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// workflow: REPORTS for the daily deposit report, BALANCE for the hourly
// balance broadcast — each can be paused separately from the ops dashboard.
export function startDepositScheduler(sendText: (chatId: string, text: string, workflow: Workflow) => Promise<void>): void {
  const chatIds = getTargetChatIds();
  if (chatIds.length === 0) {
    console.warn("[deposit-scheduler] DEPOSIT_REPORT_CHAT_IDS not set — scheduled reports/balance updates will not run.");
    return;
  }

  cron.schedule(
    REPORT_CRON,
    async () => {
      if (isPaused("REPORTS")) {
        opsEvent("SCHEDULED_JOB_SKIPPED_PAUSED", "INFO", { workflow: "REPORTS", detail: { job: "daily_deposit_report" } });
        return;
      }
      const dateIso = yesterdayLagosDateISO();
      for (const chatId of chatIds) {
        try {
          const { count, report } = await getDepositReport(chatId, dateIso);
          if (count === 0) {
            console.log(`[deposit-scheduler] no deposits to report for ${chatId} on ${dateIso}, skipping silent`);
            continue;
          }
          await sendText(chatId, report, "REPORTS");
          console.log(`[deposit-scheduler] posted daily report to ${chatId} for ${dateIso}`);
        } catch (err) {
          console.error(`[deposit-scheduler] daily report failed for ${chatId}:`, err);
        }
      }
    },
    { timezone: TIMEZONE }
  );

  cron.schedule(
    SALES_REPORT_CRON,
    async () => {
      if (isPaused("REPORTS")) {
        opsEvent("SCHEDULED_JOB_SKIPPED_PAUSED", "INFO", { workflow: "REPORTS", detail: { job: "daily_sales_report" } });
        return;
      }
      try {
        const result = await bookingDeskApi.craneDailyReport!(yesterdayLagosDateISO());
        for (const text of salesReportMessages(result)) {
          for (const chatId of chatIds) {
            await sendText(chatId, text, "REPORTS").catch((err) => console.error(`[deposit-scheduler] sales report to ${chatId} failed:`, err));
          }
        }
        console.log(`[deposit-scheduler] posted sales reports for ${result.day}`);
      } catch (err) {
        console.error("[deposit-scheduler] daily sales report failed:", err);
      }
    },
    { timezone: TIMEZONE }
  );

  // Hourly balance broadcast — 6am to 10pm, forcing a real sync first
  // (per explicit product direction: staff want to see genuinely live
  // numbers every hour, not a stale re-read of the same DB row).
  cron.schedule(
    HOURLY_BALANCE_CRON,
    async () => {
      // Skipped entirely while paused — including the forced airline sync
      // that precedes the broadcast.
      if (isPaused("BALANCE")) {
        opsEvent("SCHEDULED_JOB_SKIPPED_PAUSED", "INFO", { workflow: "BALANCE", detail: { job: "hourly_balance_broadcast" } });
        return;
      }
      try {
        console.log("[deposit-scheduler] hourly balance sync starting...");
        const balances = await getFreshBalances();
        const message = formatBalanceMessage(balances);
        for (const chatId of chatIds) {
          try {
            await sendText(chatId, message, "BALANCE");
            console.log(`[deposit-scheduler] posted hourly balance update to ${chatId}`);
          } catch (err) {
            console.error(`[deposit-scheduler] failed sending hourly balance update to ${chatId}:`, err);
          }
        }
      } catch (err) {
        console.error("[deposit-scheduler] hourly balance sync failed:", err);
      }
    },
    { timezone: TIMEZONE }
  );

  console.log(`[deposit-scheduler] started — daily report at ${REPORT_CRON}, hourly balances (with forced sync) at ${HOURLY_BALANCE_CRON} (${TIMEZONE}), targets: [${chatIds.join(",")}]`);
}
