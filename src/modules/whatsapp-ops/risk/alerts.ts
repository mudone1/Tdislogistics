import { severityRank, type DetectorKey, type Indicator, type Severity } from "./detectors";

// Turning the minute-by-minute checks into alerts people can follow: one open
// alert per check, updated while it lasts, closed when it has been normal for
// a while.

export interface AlertRow {
  id: string;
  detector: string;
  severity: string;
  status: string; // OPEN | ACKNOWLEDGED | RESOLVED
  workflow: string | null;
  openedAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  suspendedScope: string | null;
}

export const CLEAR_AFTER_MS = 30 * 60_000;
const QUIET_AFTER_ADMIN_MS = 60 * 60_000;
const HIGH_LASTS_MS = 15 * 60_000;

export interface AlertPlan {
  open: Indicator[];
  update: { id: string; indicator: Indicator; worse: boolean }[];
  resolve: string[];
}

export function planAlerts(existing: AlertRow[], indicators: Indicator[], now: Date): AlertPlan {
  const plan: AlertPlan = { open: [], update: [], resolve: [] };
  for (const ind of indicators) {
    const current = existing.find((a) => a.detector === ind.key && a.status !== "RESOLVED");
    if (current) {
      if (ind.severity) plan.update.push({ id: current.id, indicator: ind, worse: severityRank(ind.severity) > severityRank(current.severity as Severity) });
      else if (now.getTime() - current.lastSeenAt.getTime() >= CLEAR_AFTER_MS) plan.resolve.push(current.id);
      continue;
    }
    if (!ind.severity) continue;
    // Closed by hand a moment ago: not raised again for an hour, unless worse.
    const closed = existing.find((a) => a.detector === ind.key && a.resolvedBy && a.resolvedAt && now.getTime() - a.resolvedAt.getTime() < QUIET_AFTER_ADMIN_MS);
    if (closed && severityRank(ind.severity) <= severityRank(closed.severity as Severity)) continue;
    plan.open.push(ind);
  }
  return plan;
}

const CAN_SUSPEND: DetectorKey[] = ["REPEATED_REPLY", "SPIKE", "OPT_OUT"];

/**
 * What to pause for an alert, as narrowly as possible; null: nothing. Only
 * when critical, or high for 15 minutes. Once per alert, so a person's
 * resume is never undone by the same alert.
 */
export function suspendScope(alert: Pick<AlertRow, "detector" | "openedAt" | "suspendedScope">, ind: Indicator, now: Date): string | null {
  if (alert.suspendedScope || !CAN_SUSPEND.includes(ind.key)) return null;
  const lasting = ind.severity === "HIGH" && now.getTime() - alert.openedAt.getTime() >= HIGH_LASTS_MS;
  if (ind.severity !== "CRITICAL" && !lasting) return null;
  return ind.key === "REPEATED_REPLY" && ind.workflow ? ind.workflow : "GLOBAL";
}
