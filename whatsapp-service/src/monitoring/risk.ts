import type { PrismaClient } from "@prisma/client";
import { evaluate, severityRank, type Indicator, type Severity } from "../../../src/modules/whatsapp-ops/risk/detectors";
import { planAlerts, suspendScope, type AlertRow } from "../../../src/modules/whatsapp-ops/risk/alerts";
import { loadBaseline, loadRiskInput } from "../../../src/modules/whatsapp-ops/risk/load";
import type { Baseline } from "../../../src/modules/whatsapp-ops/risk/baseline";

// Runs the risk checks every minute for this number and keeps the alerts the
// dashboard shows. It only reads what was recorded: a failure here is logged
// and never touches a reply.

const HOUR = 3600_000;
export const AUTO_PROTECT_SCOPE = "PROTECT:AUTO_SUSPEND";

/** The hours an unusual amount was sent, left out of what is learned as normal. */
export function spikeHours(alerts: Pick<AlertRow, "detector" | "openedAt" | "lastSeenAt">[]): Set<string> {
  const hours = new Set<string>();
  for (const a of alerts) {
    if (a.detector !== "SPIKE") continue;
    for (let t = Math.floor((a.openedAt.getTime() - HOUR) / HOUR) * HOUR; t <= a.lastSeenAt.getTime(); t += HOUR) hours.add(new Date(t).toISOString());
  }
  return hours;
}

export class RiskMonitor {
  private baseline: { at: number; value: Baseline } | null = null;
  private running = false;
  private notBefore = 0;

  constructor(
    private readonly db: PrismaClient,
    private readonly channelId: string,
    private readonly autoProtect: () => boolean
  ) {}

  start(): void {
    setTimeout(() => void this.tick(), 45_000).unref?.();
    setInterval(() => void this.tick(), 60_000).unref?.();
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running || now.getTime() < this.notBefore) return;
    this.running = true;
    try {
      await this.check(now);
    } catch (err) {
      // The alerts table may not exist yet: look again in ten minutes.
      const missing = (err as { code?: string }).code === "P2021";
      if (missing) this.notBefore = now.getTime() + 10 * 60_000;
      console.error("[risk] check failed:", missing ? "the alerts table doesn't exist yet" : err instanceof Error ? err.message : err);
    } finally {
      this.running = false;
    }
  }

  private async check(now: Date): Promise<void> {
    const alerts = (await this.db.waAlert.findMany({
      where: { channelId: this.channelId, OR: [{ status: { not: "RESOLVED" } }, { resolvedAt: { gte: new Date(now.getTime() - 2 * HOUR) } }] },
    })) as AlertRow[];
    if (!this.baseline || now.getTime() - this.baseline.at >= HOUR) {
      const spikes = await this.db.waAlert.findMany({
        where: { channelId: this.channelId, detector: "SPIKE", openedAt: { gte: new Date(now.getTime() - 29 * 24 * HOUR) } },
        select: { detector: true, openedAt: true, lastSeenAt: true },
      });
      this.baseline = { at: now.getTime(), value: await loadBaseline(this.db, this.channelId, now, spikeHours(spikes)) };
    }
    const plan = planAlerts(alerts, evaluate(await loadRiskInput(this.db, this.channelId, now, this.baseline.value)), now);

    const openKey = (i: Indicator) => `${this.channelId}:${i.key}`;
    const facts = (i: Indicator) => ({ observed: i.observed, inferred: i.inferred, action: i.action, workflow: i.workflow, lastSeenAt: now });
    if (plan.open.length) {
      await this.db.waAlert.createMany({
        data: plan.open.map((i) => ({ channelId: this.channelId, detector: i.key, severity: i.severity!, openKey: openKey(i), openedAt: now, ...facts(i) })),
        skipDuplicates: true,
      });
      for (const i of plan.open) console.warn(`[risk] ${i.severity} ${i.key}: ${i.observed.join(" ")}`);
    }
    for (const u of plan.update) {
      await this.db.waAlert.updateMany({
        where: { id: u.id, status: { not: "RESOLVED" } },
        // Someone saw it at a lower level: worse makes it new again.
        data: { ...facts(u.indicator), ...(u.worse ? { severity: u.indicator.severity!, status: "OPEN", acknowledgedAt: null, acknowledgedByEmail: null } : {}) },
      });
    }
    if (plan.resolve.length) {
      await this.db.waAlert.updateMany({ where: { id: { in: plan.resolve }, status: { not: "RESOLVED" } }, data: { status: "RESOLVED", openKey: null, resolvedAt: now, note: "Back to normal by itself." } });
    }
    if (this.autoProtect()) await this.protect([...plan.open, ...plan.update.map((u) => u.indicator)], now);
  }

  private async protect(indicators: Indicator[], now: Date): Promise<void> {
    for (const ind of indicators.sort((a, b) => severityRank(b.severity as Severity) - severityRank(a.severity as Severity))) {
      const alert = await this.db.waAlert.findUnique({ where: { openKey: `${this.channelId}:${ind.key}` } });
      const scope = alert && suspendScope(alert, ind, now);
      if (!alert || !scope) continue;
      const reason = `${ind.label}: ${ind.observed.join(" ")}`.slice(0, 500);
      await this.db.$transaction(async (tx) => {
        await tx.waAlert.update({ where: { id: alert.id }, data: { suspendedScope: scope } });
        await tx.waControlState.createMany({ data: [{ channelId: this.channelId, scope }], skipDuplicates: true });
        // Only a running job is paused: a person's own pause is left as it is.
        const changed = await tx.waControlState.updateMany({
          where: { channelId: this.channelId, scope, state: "RUNNING" },
          data: { state: "SUSPENDED_AUTO", reason, changedBy: "automatic protection", changedByEmail: null, changedAt: now, version: { increment: 1 } },
        });
        if (!changed.count) return;
        await tx.opsAuditLog.create({ data: { actor: "automatic protection", email: "Automatic protection", action: "CONTROL_PAUSE", target: scope, detail: { from: "RUNNING", to: "SUSPENDED_AUTO", reason, alertId: alert.id, channelId: this.channelId }, at: now } });
        console.warn(`[risk] automatic protection paused ${scope}: ${reason}`);
      });
    }
  }
}
