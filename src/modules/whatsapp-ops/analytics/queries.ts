import { Prisma } from "@prisma/client";
import { prisma } from "../../airline-connectors/storage/prismaClient";
import { CHANNEL_ID } from "../control";
import { lagosDayStart } from "../status";
import { bucketStarts, type DateRange } from "./range";
import {
  busiest,
  connectionUptime,
  customerInsights,
  isUnusualGroupActivity,
  pctChange,
  summarise,
  type ConnEvent,
  type CountRow,
  type CustomerRow,
} from "./compute";

// Database queries behind the analytics pages. Every number comes from
// wa_message_events / wa_ops_events / booking_jobs — nothing is estimated.
// Lagos local time = UTC + 1 hour (no DST); buckets are computed in SQL on
// "occurredAt" + 1 hour and mapped back to UTC instants.

export type KindFilter = "all" | "PERSONAL" | "GROUP";
export function parseKind(v: string | null): KindFilter {
  return v === "PERSONAL" || v === "GROUP" ? v : "all";
}

const n = (v: unknown) =>
  typeof v === "bigint"
    ? Number(v)
    : typeof v === "number"
      ? v
      : v == null
        ? 0
        : Number(v);
const kindSql = (kind: KindFilter) =>
  kind === "all" ? Prisma.empty : Prisma.sql`AND "conversationKind" = ${kind}`;
const truncUnit = (b: DateRange["bucket"]) => Prisma.raw(`'${b}'`);

async function groupedCounts(
  from: Date,
  to: Date,
  kind: KindFilter,
): Promise<CountRow[]> {
  const rows = await prisma.waMessageEvent.groupBy({
    by: ["direction", "conversationKind", "outcome", "contentType"],
    where: {
      channelId: CHANNEL_ID,
      occurredAt: { gte: from, lt: to },
      ...(kind === "all" ? {} : { conversationKind: kind }),
    },
    _count: { _all: true },
  });
  return rows.map((r) => ({
    direction: r.direction,
    conversationKind: r.conversationKind,
    outcome: r.outcome,
    contentType: r.contentType,
    n: r._count._all,
  }));
}

async function uniques(from: Date, to: Date, kind: KindFilter) {
  const [row] = await prisma.$queryRaw<
    { customers: bigint; personal_chats: bigint; groups: bigint }[]
  >`
    SELECT COUNT(DISTINCT "participantJid") FILTER (WHERE direction = 'IN') AS customers,
           COUNT(DISTINCT "chatJid") FILTER (WHERE direction = 'IN' AND "conversationKind" = 'PERSONAL') AS personal_chats,
           COUNT(DISTINCT "chatJid") FILTER (WHERE direction = 'IN' AND "conversationKind" = 'GROUP') AS groups
    FROM wa_message_events
    WHERE "channelId" = ${CHANNEL_ID} AND "occurredAt" >= ${from} AND "occurredAt" < ${to} ${kindSql(kind)}`;
  return {
    customers: n(row?.customers),
    personalChats: n(row?.personal_chats),
    groups: n(row?.groups),
  };
}

// Time from an incoming message to the first successful reply to it.
async function responseTimes(from: Date, to: Date, kind: KindFilter) {
  const [row] = await prisma.$queryRaw<
    { p50: number | null; p90: number | null; avg: number | null; n: bigint }[]
  >`
    WITH firsts AS (
      SELECT i."waMessageId", MIN(o."occurredAt") - i."occurredAt" AS delay
      FROM wa_message_events i
      JOIN wa_message_events o
        ON o."channelId" = i."channelId" AND o.direction = 'OUT' AND o."inReplyToId" = i."waMessageId"
       AND o.outcome IN ('SENT', 'DELIVERED', 'READ')
      WHERE i."channelId" = ${CHANNEL_ID} AND i.direction = 'IN'
        AND i."occurredAt" >= ${from} AND i."occurredAt" < ${to}
        ${kind === "all" ? Prisma.empty : Prisma.sql`AND i."conversationKind" = ${kind}`}
      GROUP BY i."waMessageId", i."occurredAt"
    )
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delay)) AS p50,
           percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delay)) AS p90,
           AVG(EXTRACT(EPOCH FROM delay)) AS avg,
           COUNT(*) AS n
    FROM firsts`;
  const sec = (v: number | null | undefined) =>
    v == null ? null : Math.round(Number(v) * 10) / 10;
  return {
    medianSec: sec(row?.p50),
    p90Sec: sec(row?.p90),
    avgSec: sec(row?.avg),
    replies: n(row?.n),
  };
}

async function bookingCounts(from: Date, to: Date, kind: KindFilter) {
  const suffix =
    kind === "GROUP"
      ? "%@g.us"
      : kind === "PERSONAL"
        ? "%@s.whatsapp.net"
        : "%";
  const rows = await prisma.$queryRaw<{ status: string; n: bigint }[]>`
    SELECT status::text AS status, COUNT(*) AS n FROM booking_jobs
    WHERE "sessionKey" LIKE 'whatsapp:%' AND "sessionKey" LIKE ${suffix}
      AND "createdAt" >= ${from} AND "createdAt" < ${to}
    GROUP BY status`;
  const by = Object.fromEntries(rows.map((r) => [r.status, n(r.n)]));
  const total = rows.reduce((s, r) => s + n(r.n), 0);
  return {
    requested: total,
    succeeded: by.SUCCESS ?? 0,
    failed: by.FAILED ?? 0,
    cancelled: by.CANCELLED ?? 0,
    inProgress: (by.PENDING ?? 0) + (by.RUNNING ?? 0),
  };
}

// ─── Messaging analytics ───
export async function getMessagingAnalytics(
  range: DateRange,
  kind: KindFilter,
) {
  const unit = truncUnit(range.bucket);
  const [
    current,
    previous,
    series,
    heat,
    byWorkflow,
    uniq,
    prevUniq,
    rt,
    bookings,
    prevBookings,
  ] = await Promise.all([
    groupedCounts(range.from, range.to, kind),
    groupedCounts(range.prevFrom, range.prevTo, kind),
    prisma.$queryRaw<
      { bucket: Date; received: bigint; sent: bigint; failed: bigint }[]
    >`
      SELECT date_trunc(${unit}, "occurredAt" + interval '1 hour') - interval '1 hour' AS bucket,
             COUNT(*) FILTER (WHERE direction = 'IN') AS received,
             COUNT(*) FILTER (WHERE direction = 'OUT' AND outcome IN ('SENT', 'DELIVERED', 'READ')) AS sent,
             COUNT(*) FILTER (WHERE direction = 'OUT' AND outcome = 'FAILED') AS failed
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to} ${kindSql(kind)}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ dow: number; hour: number; n: bigint }[]>`
      SELECT EXTRACT(DOW FROM "occurredAt" + interval '1 hour')::int AS dow,
             EXTRACT(HOUR FROM "occurredAt" + interval '1 hour')::int AS hour,
             COUNT(*) AS n
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND direction = 'IN' AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to} ${kindSql(kind)}
      GROUP BY 1, 2`,
    prisma.$queryRaw<{ workflow: string | null; n: bigint }[]>`
      SELECT workflow, COUNT(*) AS n FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND direction = 'OUT' AND outcome IN ('SENT', 'DELIVERED', 'READ')
        AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to} ${kindSql(kind)}
      GROUP BY workflow ORDER BY n DESC`,
    uniques(range.from, range.to, kind),
    uniques(range.prevFrom, range.prevTo, kind),
    responseTimes(range.from, range.to, kind),
    bookingCounts(range.from, range.to, kind),
    bookingCounts(range.prevFrom, range.prevTo, kind),
  ]);

  const summary = summarise(current);
  const prev = summarise(previous);
  const byBucket = new Map(
    series.map((r) => [new Date(r.bucket).getTime(), r]),
  );
  const heatRows = heat.map((r) => ({
    dow: n(r.dow),
    hour: n(r.hour),
    n: n(r.n),
  }));
  const byHour = new Array(24).fill(0);
  for (const r of heatRows) byHour[r.hour] += r.n;

  return {
    range: {
      preset: range.preset,
      label: range.label,
      from: range.from,
      to: range.to,
      prevFrom: range.prevFrom,
      prevTo: range.prevTo,
      bucket: range.bucket,
      fromDate: range.fromDate,
      toDate: range.toDate,
    },
    kind,
    summary,
    previous: prev,
    change: {
      received: pctChange(summary.received, prev.received),
      sent: pctChange(summary.sent, prev.sent),
      answered: pctChange(summary.answered, prev.answered),
      customers: pctChange(uniq.customers, prevUniq.customers),
      bookings: pctChange(bookings.requested, prevBookings.requested),
    },
    uniques: uniq,
    previousUniques: prevUniq,
    responseTime: rt,
    bookings,
    previousBookings: prevBookings,
    busiest: busiest(heatRows),
    byHour,
    heat: heatRows,
    byWorkflow: byWorkflow.map((r) => ({
      workflow: r.workflow ?? "UNATTRIBUTED",
      n: n(r.n),
    })),
    series: bucketStarts(range).map((t) => {
      const r = byBucket.get(t.getTime());
      return {
        t,
        received: n(r?.received),
        sent: n(r?.sent),
        failed: n(r?.failed),
      };
    }),
  };
}

// ─── Customer rankings ───
export type CustomerSort =
  "messages" | "responses" | "activeDays" | "bookings" | "lastSeen";
export function parseCustomerSort(v: string | null): CustomerSort {
  return v === "responses" ||
    v === "activeDays" ||
    v === "bookings" ||
    v === "lastSeen"
    ? v
    : "messages";
}

async function customerRows(
  range: DateRange,
  kind: KindFilter,
): Promise<CustomerRow[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH ins AS (
      SELECT "participantJid" AS jid, "chatJid", "conversationKind", "waMessageId", "occurredAt"
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND direction = 'IN' AND "participantJid" IS NOT NULL
        AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to} ${kindSql(kind)}
    ),
    agg AS (
      SELECT jid,
             COUNT(*) AS messages,
             COUNT(DISTINCT "chatJid") AS chats,
             COUNT(DISTINCT date_trunc('day', "occurredAt" + interval '1 hour')) AS active_days,
             COUNT(*) FILTER (WHERE "conversationKind" = 'PERSONAL') AS personal_messages,
             COUNT(*) FILTER (WHERE "conversationKind" = 'GROUP') AS group_messages,
             MIN("occurredAt") AS first_in_range,
             MAX("occurredAt") AS last_in_range
      FROM ins GROUP BY jid
    ),
    replies AS (
      SELECT ins.jid,
             COUNT(*) AS responses,
             COUNT(*) FILTER (WHERE o.workflow = 'FLIGHT_SEARCH') AS flight_search,
             COUNT(*) FILTER (WHERE o.workflow = 'BOOKING') AS booking,
             COUNT(*) FILTER (WHERE o.workflow = 'OCR') AS documents
      FROM ins
      JOIN wa_message_events o
        ON o."channelId" = ${CHANNEL_ID} AND o.direction = 'OUT' AND o."inReplyToId" = ins."waMessageId"
       AND o.outcome IN ('SENT', 'DELIVERED', 'READ')
      GROUP BY ins.jid
    ),
    books AS (
      SELECT substring("sessionKey" from 10) AS jid,
             COUNT(*) AS requested,
             COUNT(*) FILTER (WHERE status = 'SUCCESS') AS succeeded
      FROM booking_jobs
      WHERE "sessionKey" LIKE 'whatsapp:%@s.whatsapp.net' AND "createdAt" >= ${range.from} AND "createdAt" < ${range.to}
      GROUP BY 1
    )
    SELECT agg.*, p.id AS participant_id, p."displayName" AS display_name, p."phoneMasked" AS phone_masked,
           p."firstSeenAt" AS first_seen_at, p."lastSeenAt" AS last_seen_at,
           COALESCE(r.responses, 0) AS responses, COALESCE(r.flight_search, 0) AS flight_search,
           COALESCE(r.booking, 0) AS booking, COALESCE(r.documents, 0) AS documents,
           COALESCE(b.requested, 0) AS bookings_requested, COALESCE(b.succeeded, 0) AS bookings_succeeded
    FROM agg
    LEFT JOIN wa_participants p ON p."channelId" = ${CHANNEL_ID} AND p.jid = agg.jid
    LEFT JOIN replies r ON r.jid = agg.jid
    LEFT JOIN books b ON b.jid = agg.jid`;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return rows.map((r) => ({
    jid: String(r.jid),
    participantId: (r.participant_id as string) ?? null,
    displayName: (r.display_name as string) ?? null,
    phoneMasked: (r.phone_masked as string) ?? null,
    messages: n(r.messages),
    responses: n(r.responses),
    chats: n(r.chats),
    activeDays: n(r.active_days),
    personalMessages: n(r.personal_messages),
    groupMessages: n(r.group_messages),
    firstInRange: iso(r.first_in_range)!,
    lastInRange: iso(r.last_in_range)!,
    firstSeenAt: iso(r.first_seen_at),
    lastSeenAt: iso(r.last_seen_at),
    flightSearchResponses: n(r.flight_search),
    bookingResponses: n(r.booking),
    documentResponses: n(r.documents),
    bookingsRequested: n(r.bookings_requested),
    bookingsSucceeded: n(r.bookings_succeeded),
  }));
}

// The raw JID never leaves the server: it identifies the person as surely as
// the phone number does. Rows carry the participant id instead.
function publicCustomer(r: CustomerRow) {
  const { jid: _jid, ...rest } = r;
  return rest;
}

export async function getCustomerRankings(
  range: DateRange,
  kind: KindFilter,
  sort: CustomerSort,
  order: "asc" | "desc",
  limit = 100,
) {
  const rows = await customerRows(range, kind);
  const key: Record<CustomerSort, (r: CustomerRow) => number> = {
    messages: (r) => r.messages,
    responses: (r) => r.responses,
    activeDays: (r) => r.activeDays,
    bookings: (r) => r.bookingsRequested,
    lastSeen: (r) => new Date(r.lastInRange).getTime(),
  };
  const sorted = [...rows].sort(
    (a, b) =>
      (order === "asc"
        ? key[sort](a) - key[sort](b)
        : key[sort](b) - key[sort](a)) || b.messages - a.messages,
  );
  const insights = customerInsights(rows, range.from);
  return {
    total: rows.length,
    customers: sorted.slice(0, limit).map(publicCustomer),
    insights: {
      total: insights.total,
      newCustomers: insights.newCustomers,
      returningCustomers: insights.returningCustomers,
      mostActive: insights.mostActive.map(publicCustomer),
      frequentNoBooking: insights.frequentNoBooking.map(publicCustomer),
      frequentQuotes: insights.frequentQuotes.map(publicCustomer),
      frequentDocuments: insights.frequentDocuments.map(publicCustomer),
    },
  };
}

// One customer's activity in the range (for the detail drawer).
export async function getCustomerDetail(
  participantId: string,
  range: DateRange,
) {
  const p = await prisma.waParticipant.findFirst({
    where: { id: participantId, channelId: CHANNEL_ID },
  });
  if (!p) return null;
  const [daily, byWorkflow, chats] = await Promise.all([
    prisma.$queryRaw<{ day: Date; n: bigint }[]>`
      SELECT date_trunc('day', "occurredAt" + interval '1 hour') - interval '1 hour' AS day, COUNT(*) AS n
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND direction = 'IN' AND "participantJid" = ${p.jid}
        AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ workflow: string | null; n: bigint }[]>`
      SELECT o.workflow, COUNT(*) AS n
      FROM wa_message_events i
      JOIN wa_message_events o ON o."channelId" = i."channelId" AND o.direction = 'OUT' AND o."inReplyToId" = i."waMessageId"
       AND o.outcome IN ('SENT', 'DELIVERED', 'READ')
      WHERE i."channelId" = ${CHANNEL_ID} AND i.direction = 'IN' AND i."participantJid" = ${p.jid}
        AND i."occurredAt" >= ${range.from} AND i."occurredAt" < ${range.to}
      GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw<
      { chatJid: string; kind: string; title: string | null; n: bigint }[]
    >`
      SELECT e."chatJid", e."conversationKind" AS kind, c.title, COUNT(*) AS n
      FROM wa_message_events e
      LEFT JOIN wa_conversations c ON c."channelId" = e."channelId" AND c."chatJid" = e."chatJid"
      WHERE e."channelId" = ${CHANNEL_ID} AND e.direction = 'IN' AND e."participantJid" = ${p.jid}
        AND e."occurredAt" >= ${range.from} AND e."occurredAt" < ${range.to}
      GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 20`,
  ]);
  const byDay = new Map(daily.map((d) => [new Date(d.day).getTime(), n(d.n)]));
  const days = bucketStarts({ ...range, bucket: "day" });
  return {
    participantId: p.id,
    displayName: p.displayName,
    phoneMasked: p.phoneMasked,
    canReveal: !!p.phoneEnc,
    firstSeenAt: p.firstSeenAt,
    lastSeenAt: p.lastSeenAt,
    daily: days.map((t) => ({ t, n: byDay.get(t.getTime()) ?? 0 })),
    byWorkflow: byWorkflow.map((r) => ({
      workflow: r.workflow ?? "UNATTRIBUTED",
      n: n(r.n),
    })),
    // Group chats are named; personal chats are just "Direct chat".
    chats: chats.map((c) => ({
      kind: c.kind,
      title: c.kind === "GROUP" ? (c.title ?? "Unnamed group") : "Direct chat",
      messages: n(c.n),
    })),
  };
}

// ─── Group analytics ───
export type GroupSort =
  "messages" | "responses" | "participants" | "ignored" | "lastActive";
export function parseGroupSort(v: string | null): GroupSort {
  return v === "responses" ||
    v === "participants" ||
    v === "ignored" ||
    v === "lastActive"
    ? v
    : "messages";
}

export async function getGroupAnalytics(
  range: DateRange,
  sort: GroupSort,
  order: "asc" | "desc",
  now = new Date(),
) {
  const lagosToday = lagosDayStart(now);
  const baselineFrom = new Date(lagosToday.getTime() - 14 * 86400_000);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH g AS (
      SELECT "chatJid",
             COUNT(*) FILTER (WHERE direction = 'IN') AS messages,
             COUNT(*) FILTER (WHERE direction = 'OUT' AND outcome IN ('SENT', 'DELIVERED', 'READ')) AS responses,
             COUNT(*) FILTER (WHERE direction = 'IN' AND outcome IN ('IGNORED', 'FILTERED')) AS ignored,
             COUNT(*) FILTER (WHERE direction = 'IN' AND outcome = 'ANSWERED') AS answered,
             COUNT(*) FILTER (WHERE direction = 'OUT' AND outcome = 'FAILED') AS failed,
             COUNT(DISTINCT "participantJid") FILTER (WHERE direction = 'IN') AS participants,
             MAX("occurredAt") AS last_active
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND "conversationKind" = 'GROUP' AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to}
      GROUP BY "chatJid"
    ),
    t AS (
      SELECT "chatJid",
             COUNT(*) FILTER (WHERE "occurredAt" >= ${lagosToday}) AS today,
             COUNT(*) FILTER (WHERE "occurredAt" < ${lagosToday}) AS baseline
      FROM wa_message_events
      WHERE "channelId" = ${CHANNEL_ID} AND "conversationKind" = 'GROUP' AND direction = 'IN' AND "occurredAt" >= ${baselineFrom}
      GROUP BY "chatJid"
    ),
    b AS (
      SELECT substring("sessionKey" from 10) AS "chatJid", COUNT(*) AS bookings, COUNT(*) FILTER (WHERE status = 'SUCCESS') AS booked
      FROM booking_jobs
      WHERE "sessionKey" LIKE 'whatsapp:%@g.us' AND "createdAt" >= ${range.from} AND "createdAt" < ${range.to}
      GROUP BY 1
    )
    SELECT g.*, c.id AS conversation_id, c.title, c."firstSeenAt" AS first_seen_at,
           COALESCE(t.today, 0) AS today, COALESCE(t.baseline, 0) AS baseline,
           COALESCE(b.bookings, 0) AS bookings, COALESCE(b.booked, 0) AS booked
    FROM g
    LEFT JOIN wa_conversations c ON c."channelId" = ${CHANNEL_ID} AND c."chatJid" = g."chatJid"
    LEFT JOIN t ON t."chatJid" = g."chatJid"
    LEFT JOIN b ON b."chatJid" = g."chatJid"`;

  const groups = rows.map((r) => {
    const today = n(r.today);
    const avgDaily = Math.round((n(r.baseline) / 14) * 10) / 10;
    const messages = n(r.messages);
    return {
      id: (r.conversation_id as string) ?? null,
      title: (r.title as string) ?? "Unnamed group",
      messages,
      responses: n(r.responses),
      answered: n(r.answered),
      ignored: n(r.ignored),
      failedSends: n(r.failed),
      participants: n(r.participants),
      bookingsRequested: n(r.bookings),
      bookingsSucceeded: n(r.booked),
      lastActive: new Date(r.last_active as string).toISOString(),
      firstSeenAt: r.first_seen_at
        ? new Date(r.first_seen_at as string).toISOString()
        : null,
      today,
      avgDaily,
      unusual: isUnusualGroupActivity(today, avgDaily),
      // Share of messages the bot was asked to act on (not ignored chatter).
      engagementPct: messages
        ? Math.round(((messages - n(r.ignored)) / messages) * 1000) / 10
        : null,
    };
  });
  const key: Record<GroupSort, (g: (typeof groups)[number]) => number> = {
    messages: (g) => g.messages,
    responses: (g) => g.responses,
    participants: (g) => g.participants,
    ignored: (g) => g.ignored,
    lastActive: (g) => new Date(g.lastActive).getTime(),
  };
  groups.sort(
    (a, b) =>
      (order === "asc"
        ? key[sort](a) - key[sort](b)
        : key[sort](b) - key[sort](a)) || b.messages - a.messages,
  );
  return {
    total: groups.length,
    totals: {
      messages: groups.reduce((s, g) => s + g.messages, 0),
      responses: groups.reduce((s, g) => s + g.responses, 0),
      ignored: groups.reduce((s, g) => s + g.ignored, 0),
    },
    unusualToday: groups.filter((g) => g.unusual).length,
    groups,
  };
}

// ─── WhatsApp monitoring (connection + delivery health) ───
const CONN_TYPES = [
  "CONNECTION_OPEN",
  "CONNECTION_CLOSE",
  "QR_ISSUED",
  "SERVICE_STARTED",
];

// Baileys DisconnectReason codes → plain words.
export function disconnectReason(
  code: number | null | undefined,
  loggedOut?: boolean,
): string {
  if (loggedOut || code === 401) return "Logged out (needs a new QR scan)";
  switch (code) {
    case 408:
      return "Connection timed out";
    case 411:
      return "Multi-device mismatch";
    case 428:
      return "Connection closed by WhatsApp";
    case 440:
      return "Replaced by another session";
    case 500:
      return "Bad session data";
    case 503:
      return "WhatsApp unavailable";
    case 515:
      return "Restart required (normal after pairing)";
    case 403:
      return "Forbidden by WhatsApp";
    default:
      return code ? `Closed (code ${code})` : "Closed (no reason given)";
  }
}

export async function getMonitoring(range: DateRange, now = new Date()) {
  const [channel, before, events, opsCounts, delivery, failures] =
    await Promise.all([
      prisma.waChannel.findUnique({ where: { id: CHANNEL_ID } }),
      prisma.waOpsEvent.findFirst({
        where: {
          channelId: CHANNEL_ID,
          type: { in: CONN_TYPES },
          occurredAt: { lt: range.from },
        },
        orderBy: { occurredAt: "desc" },
      }),
      prisma.waOpsEvent.findMany({
        where: {
          channelId: CHANNEL_ID,
          type: { in: CONN_TYPES },
          occurredAt: { gte: range.from, lt: range.to },
        },
        orderBy: { occurredAt: "asc" },
        take: 2000,
      }),
      prisma.waOpsEvent.groupBy({
        by: ["type", "severity"],
        where: {
          channelId: CHANNEL_ID,
          occurredAt: { gte: range.from, lt: range.to },
        },
        _count: { _all: true },
      }),
      prisma.waMessageEvent.groupBy({
        by: ["outcome"],
        where: {
          channelId: CHANNEL_ID,
          direction: "OUT",
          occurredAt: { gte: range.from, lt: range.to },
        },
        _count: { _all: true },
      }),
      prisma.waMessageEvent.findMany({
        where: {
          channelId: CHANNEL_ID,
          direction: "OUT",
          outcome: "FAILED",
          occurredAt: { gte: range.from, lt: range.to },
        },
        orderBy: { occurredAt: "desc" },
        take: 20,
        select: {
          occurredAt: true,
          workflow: true,
          conversationKind: true,
          errorDetail: true,
        },
      }),
    ]);

  const conn: ConnEvent[] = events.map((e) => ({
    type: e.type,
    at: e.occurredAt,
  }));
  const uptime = connectionUptime(
    before ? { type: before.type, at: before.occurredAt } : null,
    conn,
    range.from,
    range.to,
    now,
    channel?.lastHeartbeatAt ?? null,
  );

  const closes = events.filter((e) => e.type === "CONNECTION_CLOSE");
  const reasons = new Map<string, number>();
  for (const e of closes) {
    const d = (e.detail ?? {}) as {
      statusCode?: number | null;
      loggedOut?: boolean;
    };
    const label = disconnectReason(d.statusCode, d.loggedOut);
    reasons.set(label, (reasons.get(label) ?? 0) + 1);
  }

  const out = Object.fromEntries(
    delivery.map((d) => [d.outcome, d._count._all]),
  );
  const sent = (out.SENT ?? 0) + (out.DELIVERED ?? 0) + (out.READ ?? 0);
  const attempted = sent + (out.FAILED ?? 0);
  const heartbeatAgeSec = channel?.lastHeartbeatAt
    ? Math.round((now.getTime() - channel.lastHeartbeatAt.getTime()) / 1000)
    : null;

  return {
    process: {
      lastHeartbeatAt: channel?.lastHeartbeatAt ?? null,
      heartbeatAgeSec,
      alive: heartbeatAgeSec != null && heartbeatAgeSec < 180,
      connectionState: channel?.connectionState ?? null,
      processStartedAt: channel?.processStartedAt ?? null,
      provider: channel?.provider ?? null,
      numberMasked: channel?.displayNumberMasked ?? null,
    },
    uptime,
    counts: {
      disconnects: closes.length,
      reconnects: events.filter((e) => e.type === "CONNECTION_OPEN").length,
      qrScansRequested: events.filter((e) => e.type === "QR_ISSUED").length,
      restarts: events.filter((e) => e.type === "SERVICE_STARTED").length,
      duplicatesPrevented: opsCounts
        .filter((c) => c.type === "DUPLICATE_INBOUND_PREVENTED")
        .reduce((s, c) => s + c._count._all, 0),
      warnings: opsCounts
        .filter((c) => c.severity === "WARN")
        .reduce((s, c) => s + c._count._all, 0),
      errors: opsCounts
        .filter((c) => c.severity === "ERROR")
        .reduce((s, c) => s + c._count._all, 0),
    },
    disconnectReasons: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    delivery: {
      attempted,
      sent,
      delivered: (out.DELIVERED ?? 0) + (out.READ ?? 0),
      read: out.READ ?? 0,
      failed: out.FAILED ?? 0,
      successPct: attempted ? Math.round((sent / attempted) * 1000) / 10 : null,
    },
    recentFailures: failures,
    timeline: events
      .slice(-200)
      .reverse()
      .map((e) => {
        const d = (e.detail ?? {}) as {
          statusCode?: number | null;
          loggedOut?: boolean;
        };
        return {
          at: e.occurredAt,
          type: e.type,
          severity: e.severity,
          note:
            e.type === "CONNECTION_CLOSE"
              ? disconnectReason(d.statusCode, d.loggedOut)
              : null,
        };
      }),
    opsEventCounts: opsCounts
      .map((c) => ({ type: c.type, severity: c.severity, n: c._count._all }))
      .sort((a, b) => b.n - a.n),
  };
}
