import cron from "node-cron";
import { isPaused, opsEvent } from "./monitoring";
import type { Workflow } from "./monitoring/types";
import { getDepositReport } from "./assistantClient";


const REPORT_CRON = "30 0 * * *";
const TIMEZONE = "Africa/Lagos";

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

// Group chat(s) to post scheduled updates to — comma-separated JIDs.
function getTargetChatIds(): string[] {
  const raw = process.env.DEPOSIT_REPORT_CHAT_IDS || "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// workflow: REPORTS for the daily deposit report (pausable from the ops dashboard).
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

  // No hourly balance broadcast (TDIS, 2026-12-22): balances only on request,
  // "balance update" / "bal update".

  console.log(`[deposit-scheduler] started — daily deposit report at ${REPORT_CRON} (${TIMEZONE}), targets: [${chatIds.join(",")}]`);
}
