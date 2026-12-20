import { prisma } from "../../airline-connectors/storage/prismaClient";
import type { OpsUser } from "../auth/opsAuth";
import { OpsRequestError, isMissingTableError } from "../control";
import { lagosHour, type Baseline } from "./baseline";
import { DETECTORS, evaluate, overall, severityRank, usualMax, type DetectorKey, type Indicator, type Severity } from "./detectors";
import { loadBaseline, loadHourly, loadRiskInput } from "./load";

// Behaviour Analysis and Risk & Alerts (Phase 4), website side. The bot writes
// the alerts (whatsapp-service/src/monitoring/risk.ts); people answer them here.

const HOUR = 3600_000;
const AUTO_PROTECT_SCOPE = "PROTECT:AUTO_SUSPEND"; // read by the bot with its pause states

const baselines = new Map<string, { at: number; value: Baseline }>();
async function baselineOf(channelId: string, now: Date): Promise<Baseline> {
  const kept = baselines.get(channelId);
  if (kept && now.getTime() - kept.at < 10 * 60_000) return kept.value;
  const value = await loadBaseline(prisma, channelId, now);
  baselines.set(channelId, { at: now.getTime(), value });
  return value;
}

/** For the header: the worst alert still open. null: no alerts table yet, or the bot hasn't reported for 5 minutes. */
export async function getRiskSummary(channelId: string): Promise<{ severity: Severity | null; open: number } | null> {
  try {
    const open = await prisma.waAlert.findMany({ where: { channelId, status: { not: "RESOLVED" } }, select: { severity: true } });
    const channel = await prisma.waChannel.findUnique({ where: { id: channelId }, select: { lastHeartbeatAt: true } });
    if (!channel?.lastHeartbeatAt || Date.now() - channel.lastHeartbeatAt.getTime() > 5 * 60_000) return null;
    return { severity: overall(open as { severity: Severity }[]), open: open.length };
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}

export interface AlertView {
  id: string;
  label: string;
  severity: Severity;
  status: string;
  workflow: string | null;
  observed: string[];
  inferred: string | null;
  action: string | null;
  openedAt: string;
  lastSeenAt: string;
  acknowledgedAt: string | null;
  acknowledgedByEmail: string | null;
  resolvedAt: string | null;
  resolvedByEmail: string | null;
  note: string | null;
  suspendedScope: string | null;
}

export interface RiskView {
  indicators: Indicator[];
  learningDays: number | null; // days learned so far while still learning
  open: AlertView[] | null; // null: the alerts table doesn't exist yet
  recent: AlertView[];
  autoProtect: { on: boolean; changedByEmail: string | null; changedAt: string | null };
}

export async function getRisk(channelId: string, now = new Date()): Promise<RiskView> {
  const baseline = await baselineOf(channelId, now);
  const input = await loadRiskInput(prisma, channelId, now, baseline);
  const alerts = await prisma.waAlert
      .findMany({ where: { channelId, OR: [{ status: { not: "RESOLVED" } }, { openedAt: { gte: new Date(now.getTime() - 30 * 24 * HOUR) } }] }, orderBy: { openedAt: "desc" }, take: 200 })
      .catch((err) => {
        if (isMissingTableError(err)) return null;
        throw err;
      });
  const auto = await prisma.waControlState.findUnique({ where: { channelId_scope: { channelId, scope: AUTO_PROTECT_SCOPE } } });
  const views = alerts?.map((a): AlertView => ({
    id: a.id,
    label: DETECTORS[a.detector as DetectorKey]?.[0] ?? a.detector,
    severity: a.severity as Severity,
    status: a.status,
    workflow: a.workflow,
    observed: a.observed,
    inferred: a.inferred,
    action: a.action,
    openedAt: a.openedAt.toISOString(),
    lastSeenAt: a.lastSeenAt.toISOString(),
    acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByEmail: a.acknowledgedByEmail,
    resolvedAt: a.resolvedAt?.toISOString() ?? null,
    resolvedByEmail: a.resolvedByEmail,
    note: a.note,
    suspendedScope: a.suspendedScope,
  }));
  return {
    indicators: evaluate(input).sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
    learningDays: baseline.learning ? Math.floor(baseline.days) : null,
    open: views?.filter((a) => a.status !== "RESOLVED").sort((a, b) => severityRank(b.severity) - severityRank(a.severity)) ?? null,
    recent: views?.filter((a) => a.status === "RESOLVED") ?? [],
    autoProtect: { on: auto?.state === "ON", changedByEmail: auto?.changedByEmail ?? null, changedAt: auto?.changedAt.toISOString() ?? null },
  };
}

/** "I've seen it" or "closed", by an admin, with the note kept in the audit log. */
export async function answerAlert(id: string, body: { action?: unknown; note?: unknown }, user: OpsUser, ip: string | null): Promise<void> {
  if (body.action !== "ACKNOWLEDGE" && body.action !== "RESOLVE") throw new OpsRequestError(400, "action must be ACKNOWLEDGE or RESOLVE");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  if (body.action === "RESOLVE" && note.length < 5) throw new OpsRequestError(400, "Write what was done (at least 5 characters)");
  const now = new Date();
  const resolve = body.action === "RESOLVE";
  await prisma.$transaction(async (tx) => {
    const changed = await tx.waAlert.updateMany({
      where: { id, status: resolve ? { in: ["OPEN", "ACKNOWLEDGED"] } : "OPEN" },
      data: resolve
        ? { status: "RESOLVED", openKey: null, resolvedAt: now, resolvedBy: user.userId, resolvedByEmail: user.email, note }
        : { status: "ACKNOWLEDGED", acknowledgedAt: now, acknowledgedByEmail: user.email },
    });
    if (!changed.count) throw new OpsRequestError(409, "This alert has already changed. Reload the page.");
    await tx.opsAuditLog.create({ data: { actor: user.userId, email: user.email, action: resolve ? "ALERT_RESOLVE" : "ALERT_ACKNOWLEDGE", target: id, detail: note ? { note } : {}, ip, at: now } });
  });
}

export async function setAutoProtect(channelId: string, on: unknown, user: OpsUser, ip: string | null): Promise<void> {
  if (typeof on !== "boolean") throw new OpsRequestError(400, "on must be true or false");
  const now = new Date();
  const set = { state: on ? "ON" : "OFF", changedBy: user.userId, changedByEmail: user.email, changedAt: now };
  await prisma.$transaction([
    prisma.waControlState.upsert({ where: { channelId_scope: { channelId, scope: AUTO_PROTECT_SCOPE } }, create: { channelId, scope: AUTO_PROTECT_SCOPE, version: 1, ...set }, update: { ...set, version: { increment: 1 } } }),
    prisma.opsAuditLog.create({ data: { actor: user.userId, email: user.email, action: on ? "AUTO_PROTECT_ON" : "AUTO_PROTECT_OFF", target: channelId, detail: {}, ip, at: now } }),
  ]);
}

export interface BehaviourView {
  days: number;
  learning: boolean;
  usualMaxNow: number;
  thisHour: { in: number; out: number };
  today: { in: number; out: number; usualIn: number; usualOut: number }; // up to the last full hour
  hours: { t: string; in: number; out: number; usualIn: number; usualOut: number }[]; // last 24 full hours
  normal: Baseline["hours"];
  unusual: { t: string; kind: "MORE_SENT" | "MORE_RECEIVED" | "SILENT"; count: number; usual: number }[]; // last 7 days
}

export async function getBehaviour(channelId: string, now = new Date()): Promise<BehaviourView> {
  const baseline = await baselineOf(channelId, now);
  const current = Math.floor(now.getTime() / HOUR) * HOUR;
  const weekAgo = current - 7 * 24 * HOUR;
  const rows = await loadHourly(prisma, channelId, new Date(weekAgo), now);
  const by = new Map(rows.map((r) => [new Date(r.hour).getTime(), r]));
  const normal = (t: number) => baseline.hours[lagosHour(new Date(t))];
  const at = (t: number) => ({ t: new Date(t).toISOString(), in: by.get(t)?.in ?? 0, out: by.get(t)?.out ?? 0, usualIn: normal(t).inAverage, usualOut: normal(t).outAverage });

  const hours = Array.from({ length: 24 }, (_, i) => at(current - (24 - i) * HOUR));
  const dayStart = Math.floor((now.getTime() + HOUR) / (24 * HOUR)) * 24 * HOUR - HOUR;
  const today = { in: 0, out: 0, usualIn: 0, usualOut: 0 };
  for (let t = dayStart; t < current; t += HOUR) {
    const h = at(t);
    today.in += h.in;
    today.out += h.out;
    today.usualIn += h.usualIn;
    today.usualOut += h.usualOut;
  }

  const unusual: BehaviourView["unusual"] = [];
  const first = rows.length ? new Date(rows[0].hour).getTime() : current;
  for (let t = Math.max(weekAgo, first); t < current; t += HOUR) {
    const h = at(t);
    const n = normal(t);
    const outMax = Math.max(n.outP95, 10);
    const inMax = Math.max(n.inP95, 20);
    if (h.out > outMax * 2) unusual.push({ t: h.t, kind: "MORE_SENT", count: h.out, usual: n.outP95 });
    if (h.in > inMax * 2) unusual.push({ t: h.t, kind: "MORE_RECEIVED", count: h.in, usual: n.inP95 });
    if (h.in === 0 && n.inMedian >= 10) unusual.push({ t: h.t, kind: "SILENT", count: 0, usual: n.inMedian });
  }
  return {
    days: baseline.days,
    learning: baseline.learning,
    usualMaxNow: usualMax(baseline, now),
    thisHour: { in: by.get(current)?.in ?? 0, out: by.get(current)?.out ?? 0 },
    today: { ...today, usualIn: Math.round(today.usualIn), usualOut: Math.round(today.usualOut) },
    hours,
    normal: baseline.hours,
    unusual: unusual.reverse().slice(0, 50),
  };
}
