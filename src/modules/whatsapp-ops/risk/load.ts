import type { PrismaClient } from "@prisma/client";
import { BASELINE_DAYS, buildBaseline, type Baseline, type HourCount } from "./baseline";
import type { RiskInput } from "./detectors";

// Reads the facts the checks need. Used by the bot (every minute) and by the
// dashboard (the numbers now), so both always see the same thing. One query at
// a time: the database allows few connections, shared by the bot and the site.

type Db = Pick<PrismaClient, "waMessageEvent" | "waConversation" | "waOpsEvent" | "waChannel" | "$queryRaw">;
const MIN = 60_000;

export async function loadHourly(db: Db, channelId: string, from: Date, to: Date): Promise<HourCount[]> {
  const rows = await db.$queryRaw<{ hour: Date; n_in: number; n_out: number }[]>`
    SELECT date_trunc('hour', "occurredAt") AS hour,
           count(*) FILTER (WHERE direction = 'IN')::int AS n_in,
           count(*) FILTER (WHERE direction = 'OUT' AND outcome <> 'FAILED')::int AS n_out
    FROM wa_message_events
    WHERE "channelId" = ${channelId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}
    GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ hour: new Date(r.hour).toISOString(), in: r.n_in, out: r.n_out }));
}

export async function loadBaseline(db: Db, channelId: string, now: Date, exclude?: Set<string>): Promise<Baseline> {
  return buildBaseline(await loadHourly(db, channelId, new Date(now.getTime() - BASELINE_DAYS * 24 * 60 * MIN), now), now, exclude);
}

export async function loadRiskInput(db: Db, channelId: string, now: Date, baseline: Baseline): Promise<RiskInput> {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MIN);
  const messages = await db.waMessageEvent.findMany({
    where: { channelId, occurredAt: { gte: ago(60), lte: now } },
    select: { chatJid: true, direction: true, outcome: true, workflow: true, textHash: true, inReplyToId: true, occurredAt: true },
    orderBy: { occurredAt: "asc" },
    take: 5000,
  });
  const events = await db.waOpsEvent.findMany({
    where: { channelId, occurredAt: { gte: ago(60), lte: now }, type: { in: ["CONNECTION_CLOSE", "CONNECTION_OPEN", "MESSAGE_UNOPENED", "MESSAGE_RECOVERED"] } },
    select: { type: true, waMessageId: true, detail: true, occurredAt: true },
  });
  const feedback = await db.waOpsEvent.groupBy({ by: ["type"], where: { channelId, occurredAt: { gte: ago(24 * 60), lte: now }, type: { in: ["FEEDBACK_OPT_OUT", "FEEDBACK_COMPLAINT"] } }, _count: { _all: true } });
  const inboundLast2h = await db.waMessageEvent.count({ where: { channelId, direction: "IN", occurredAt: { gte: ago(120), lte: now } } });
  const channel = await db.waChannel.findUnique({ where: { id: channelId }, select: { connectionState: true } });
  const writtenTo = [...new Set(messages.filter((m) => m.direction === "OUT").map((m) => m.chatJid))];
  const inbound = writtenTo.length ? await db.waMessageEvent.groupBy({ by: ["chatJid"], where: { channelId, direction: "IN", chatJid: { in: writtenTo }, occurredAt: { gte: ago(25 * 60), lte: now } }, _max: { occurredAt: true } }) : [];
  const optedOut = writtenTo.length ? await db.waConversation.findMany({ where: { channelId, chatJid: { in: writtenTo }, optedOutAt: { not: null } }, select: { chatJid: true, optedOutAt: true } }) : [];
  const count = (type: string) => feedback.find((f) => f.type === type)?._count._all ?? 0;
  return {
    now,
    messages,
    events,
    lastInbound: new Map(inbound.flatMap((r) => (r._max.occurredAt ? [[r.chatJid, r._max.occurredAt] as const] : []))),
    optedOut: new Map(optedOut.map((c) => [c.chatJid, c.optedOutAt!])),
    complaints24h: count("FEEDBACK_COMPLAINT"),
    optOuts24h: count("FEEDBACK_OPT_OUT"),
    inboundLast2h,
    connected: channel?.connectionState === "OPEN",
    baseline,
  };
}
