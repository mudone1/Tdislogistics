import { prisma } from "../airline-connectors/storage/prismaClient";
import { getRiskSummary } from "./risk/server";
import { getControlStates, getFeatures, listChannels, CHANNEL_ID as MAIN_CHANNEL } from "./control";

// Africa/Lagos is UTC+1 all year (no DST), so "today in Lagos" starts at
// 23:00 UTC the previous day.
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
export function lagosDayStart(now: Date = new Date()): Date {
  const lagos = new Date(now.getTime() + LAGOS_OFFSET_MS);
  return new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - LAGOS_OFFSET_MS);
}

export interface TodayCounts {
  received: number;
  sent: number;
  answered: number;
  failedSends: number;
  deferred: number;
  ignored: number;
}

export function summariseToday(groups: { direction: string; outcome: string; _count: { _all: number } }[]): TodayCounts {
  const n = (dir: string, outcomes: string[]) =>
    groups.filter((g) => g.direction === dir && outcomes.includes(g.outcome)).reduce((sum, g) => sum + g._count._all, 0);
  return {
    received: n("IN", ["RECEIVED", "DEFERRED", "IGNORED", "FILTERED", "ANSWERED", "FAILED"]),
    sent: n("OUT", ["SENT", "DELIVERED", "READ"]),
    answered: n("IN", ["ANSWERED"]),
    failedSends: n("OUT", ["FAILED"]),
    deferred: n("IN", ["DEFERRED"]),
    ignored: n("IN", ["IGNORED", "FILTERED"]),
  };
}

export async function getOpsStatus(CHANNEL_ID = MAIN_CHANNEL) {
  const since = lagosDayStart();
  const [states, connectionEvent, lastApplied, todayGroups, heldCount, recentActions, features, channels, risk] = await Promise.all([
    getControlStates(CHANNEL_ID),
    prisma.waOpsEvent.findFirst({
      where: { channelId: CHANNEL_ID, type: { in: ["CONNECTION_OPEN", "CONNECTION_CLOSE", "QR_ISSUED"] } },
      orderBy: { occurredAt: "desc" },
    }),
    prisma.waOpsEvent.findFirst({ where: { channelId: CHANNEL_ID, type: "CONTROL_STATE_APPLIED" }, orderBy: { occurredAt: "desc" } }),
    prisma.waMessageEvent.groupBy({
      by: ["direction", "outcome"],
      where: { channelId: CHANNEL_ID, occurredAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.waOutbox.count({ where: { channelId: CHANNEL_ID, status: "HELD" } }),
    prisma.opsAuditLog.findMany({ where: { action: { startsWith: "CONTROL_" } }, orderBy: { at: "desc" }, take: 15 }),
    getFeatures(CHANNEL_ID),
    listChannels(),
    getRiskSummary(CHANNEL_ID),
  ]);

  const connection = !connectionEvent
    ? { state: "UNKNOWN" as const, since: null, detail: null }
    : {
        state: connectionEvent.type === "CONNECTION_OPEN" ? ("CONNECTED" as const) : connectionEvent.type === "QR_ISSUED" ? ("NEEDS_PAIRING" as const) : ("DISCONNECTED" as const),
        since: connectionEvent.occurredAt.toISOString(),
        detail: connectionEvent.detail,
      };

  const global = states.find((s) => s.scope === "GLOBAL")!;
  const pausedWorkflows = states.filter((s) => s.scope !== "GLOBAL" && s.state !== "RUNNING").map((s) => s.scope);

  return {
    channelId: CHANNEL_ID,
    channels,
    features,
    generatedAt: new Date().toISOString(),
    todayStartsAt: since.toISOString(),
    connection,
    risk,
    bot: {
      state: global.state !== "RUNNING" ? global.state : pausedWorkflows.length ? "PARTIALLY_PAUSED" : "RUNNING",
      pausedWorkflows,
      // When the bot last confirmed it picked up a control change.
      lastAppliedAt: lastApplied?.occurredAt.toISOString() ?? null,
      lastAppliedDetail: lastApplied?.detail ?? null,
    },
    controls: states,
    today: summariseToday(todayGroups),
    outboxHeld: heldCount,
    recentActions: recentActions.map((a) => ({
      at: a.at.toISOString(),
      email: a.email,
      action: a.action,
      target: a.target,
      detail: a.detail,
    })),
  };
}
