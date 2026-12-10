import { prisma } from "../airline-connectors/storage/prismaClient";
import { CHANNEL_ID, OpsRequestError } from "./control";
import { bucketStarts, type DateRange } from "./analytics/range";
import type { OpsUser } from "./auth/opsAuth";
import { decryptPii } from "./pii";

// Document & image extraction (Phase 3): stats, the extraction log, the
// review queue, and an audited view of what the bot replied. Rows come from
// wa_extractions, written by whatsapp-service; images are never stored.

export const EXTRACTION_KINDS = [
  "ID",
  "TICKET",
  "NOTE",
  "NONE",
  "ERROR",
] as const;
export const CHECK_LEVELS = ["HIGH", "MEDIUM", "LOW", "NONE"] as const;
export const REVIEW_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "CORRECTED",
  "DISMISSED",
  "NOT_NEEDED",
] as const;
export const REVIEW_DECISIONS = [
  "CONFIRMED",
  "CORRECTED",
  "DISMISSED",
] as const;
type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export interface ExtractionFilters {
  kind: string | null;
  level: string | null;
  review: string | null; // a status, or "open" = PENDING
}

export function parseExtractionFilters(q: URLSearchParams): ExtractionFilters {
  const pick = (v: string | null, allowed: readonly string[]) =>
    v && allowed.includes(v) ? v : null;
  const review = q.get("review");
  return {
    kind: pick(q.get("kind"), EXTRACTION_KINDS),
    level: pick(q.get("level"), CHECK_LEVELS),
    review: review === "open" ? "PENDING" : pick(review, REVIEW_STATUSES),
  };
}

const n = (v: unknown) =>
  typeof v === "bigint"
    ? Number(v)
    : typeof v === "number"
      ? v
      : Number(v ?? 0);

export async function getExtractionOverview(
  range: DateRange,
  filters: ExtractionFilters,
  limit = 200,
) {
  const where = {
    channelId: CHANNEL_ID,
    occurredAt: { gte: range.from, lt: range.to },
    ...(filters.kind ? { kind: filters.kind } : {}),
    ...(filters.level ? { checkLevel: filters.level } : {}),
    ...(filters.review ? { reviewStatus: filters.review } : {}),
  };
  const inRange = {
    channelId: CHANNEL_ID,
    occurredAt: { gte: range.from, lt: range.to },
  };
  const unit = range.bucket;

  const [byKind, byLevel, bySource, byReview, timing, openQueue, rows, series] =
    await Promise.all([
      prisma.waExtraction.groupBy({
        by: ["kind", "readable"],
        where: inRange,
        _count: { _all: true },
      }),
      prisma.waExtraction.groupBy({
        by: ["checkLevel"],
        where: { ...inRange, kind: { notIn: ["NONE"] } },
        _count: { _all: true },
      }),
      prisma.waExtraction.groupBy({
        by: ["source"],
        where: inRange,
        _count: { _all: true },
      }),
      prisma.waExtraction.groupBy({
        by: ["reviewStatus"],
        where: inRange,
        _count: { _all: true },
      }),
      prisma.$queryRaw<{ p50: number | null; p90: number | null }[]>`
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY "durationMs") AS p50,
             percentile_cont(0.9) WITHIN GROUP (ORDER BY "durationMs") AS p90
      FROM wa_extractions
      WHERE "channelId" = ${CHANNEL_ID} AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to}
        AND kind <> 'NONE' AND "durationMs" > 0`,
      // The queue isn't limited to the range: anything still waiting shows.
      prisma.waExtraction.count({
        where: { channelId: CHANNEL_ID, reviewStatus: "PENDING" },
      }),
      prisma.waExtraction.findMany({
        where,
        orderBy: { occurredAt: "desc" },
        take: limit,
      }),
      prisma.$queryRaw<{ bucket: Date; read: bigint; problems: bigint }[]>`
      SELECT date_trunc(${unit}, "occurredAt" + interval '1 hour') - interval '1 hour' AS bucket,
             COUNT(*) FILTER (WHERE kind IN ('ID', 'TICKET', 'NOTE') AND readable IS NOT FALSE) AS read,
             COUNT(*) FILTER (WHERE kind = 'ERROR' OR readable = false) AS problems
      FROM wa_extractions
      WHERE "channelId" = ${CHANNEL_ID} AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to}
      GROUP BY 1 ORDER BY 1`,
    ]);

  const count = (pred: (r: (typeof byKind)[number]) => boolean) =>
    byKind.filter(pred).reduce((s, r) => s + r._count._all, 0);
  const documents = count(
    (r) => r.kind === "ID" || r.kind === "TICKET" || r.kind === "NOTE",
  );
  const unreadable = count(
    (r) =>
      (r.kind === "ID" || r.kind === "TICKET" || r.kind === "NOTE") &&
      r.readable === false,
  );
  const errors = count((r) => r.kind === "ERROR");

  // Chat names for the log: group subject, or the masked number for a direct chat.
  const chats = await prisma.waConversation.findMany({
    where: {
      channelId: CHANNEL_ID,
      chatJid: { in: [...new Set(rows.map((r) => r.chatJid))] },
    },
    select: { chatJid: true, kind: true, title: true, phoneMasked: true },
  });
  const chatName = new Map(
    chats.map((c) => [
      c.chatJid,
      c.kind === "GROUP"
        ? (c.title ?? "Unnamed group")
        : (c.phoneMasked ?? c.title ?? "Direct chat"),
    ]),
  );
  const byBucket = new Map(
    series.map((s) => [new Date(s.bucket).getTime(), s]),
  );

  return {
    bucket: range.bucket,
    summary: {
      attempts: count(() => true),
      documents,
      ids: count((r) => r.kind === "ID"),
      tickets: count((r) => r.kind === "TICKET"),
      notes: count((r) => r.kind === "NOTE"),
      notDocuments: count((r) => r.kind === "NONE"),
      unreadable,
      errors,
      readPct:
        documents + errors
          ? Math.round(
              ((documents - unreadable) / (documents + errors)) * 1000,
            ) / 10
          : null,
      medianMs:
        timing[0]?.p50 != null ? Math.round(Number(timing[0].p50)) : null,
      p90Ms: timing[0]?.p90 != null ? Math.round(Number(timing[0].p90)) : null,
      openReviews: openQueue,
    },
    byLevel: Object.fromEntries(
      byLevel.map((r) => [r.checkLevel, r._count._all]),
    ),
    bySource: Object.fromEntries(
      bySource.map((r) => [r.source, r._count._all]),
    ),
    byReview: Object.fromEntries(
      byReview.map((r) => [r.reviewStatus, r._count._all]),
    ),
    series: bucketStarts(range).map((t) => {
      const s = byBucket.get(t.getTime());
      return { t, read: n(s?.read), problems: n(s?.problems) };
    }),
    items: rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurredAt,
      chat:
        chatName.get(r.chatJid) ??
        (r.conversationKind === "GROUP" ? "Unnamed group" : "Direct chat"),
      conversationKind: r.conversationKind,
      source: r.source,
      trigger: r.trigger,
      page: r.page,
      kind: r.kind,
      readable: r.readable,
      checkLevel: r.checkLevel,
      checkNotes: r.checkNotes,
      passengerCount: r.passengerCount,
      hasPnr: r.hasPnr,
      hasTicketNumber: r.hasTicketNumber,
      hasDateOfBirth: r.hasDateOfBirth,
      replied: r.replied,
      canViewReply: !!r.replyEnc,
      error: r.error,
      durationMs: r.durationMs,
      reviewStatus: r.reviewStatus,
      reviewReason: r.reviewReason,
      reviewedByEmail: r.reviewedByEmail,
      reviewedAt: r.reviewedAt,
      reviewNote: r.reviewNote,
    })),
  };
}

export function validateReview(body: { decision?: unknown; note?: unknown }): {
  decision: ReviewDecision;
  note: string | null;
} {
  const decision = body.decision;
  if (
    typeof decision !== "string" ||
    !(REVIEW_DECISIONS as readonly string[]).includes(decision)
  ) {
    throw new OpsRequestError(
      400,
      "decision must be CONFIRMED, CORRECTED or DISMISSED",
      "BAD_DECISION",
    );
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (decision === "CORRECTED" && note.length < 3) {
    throw new OpsRequestError(
      400,
      "Say what was wrong (at least 3 characters)",
      "NOTE_REQUIRED",
    );
  }
  if (note.length > 500)
    throw new OpsRequestError(
      400,
      "Keep the note under 500 characters",
      "NOTE_TOO_LONG",
    );
  return { decision: decision as ReviewDecision, note: note || null };
}

// Mark one extraction reviewed. Any extraction can be reviewed (also ones
// the rules didn't flag); a reviewed one can be reviewed again.
export async function reviewExtraction(
  id: string,
  body: { decision?: unknown; note?: unknown },
  user: OpsUser,
  ip: string | null,
) {
  const { decision, note } = validateReview(body);
  return prisma.$transaction(async (tx) => {
    const row = await tx.waExtraction.findFirst({
      where: { id, channelId: CHANNEL_ID },
    });
    if (!row)
      throw new OpsRequestError(404, "Extraction not found", "NOT_FOUND");
    const updated = await tx.waExtraction.update({
      where: { id },
      data: {
        reviewStatus: decision,
        reviewNote: note,
        reviewedBy: user.userId,
        reviewedByEmail: user.email,
        reviewedAt: new Date(),
      },
    });
    await tx.opsAuditLog.create({
      data: {
        actor: user.userId,
        email: user.email,
        action: `EXTRACTION_${decision}`,
        target: id,
        detail: { from: row.reviewStatus, to: decision, note, kind: row.kind },
        ip,
      },
    });
    return {
      id: updated.id,
      reviewStatus: updated.reviewStatus,
      reviewNote: updated.reviewNote,
      reviewedAt: updated.reviewedAt,
      reviewedByEmail: updated.reviewedByEmail,
    };
  });
}

// What the bot replied (names, PNR). Admins only, reason required, audited.
export async function revealExtractionReply(
  id: string,
  reason: unknown,
  user: OpsUser,
  ip: string | null,
) {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 5 || why.length > 500)
    throw new OpsRequestError(
      400,
      "Give a reason (5–500 characters)",
      "REASON_REQUIRED",
    );
  const row = await prisma.waExtraction.findFirst({
    where: { id, channelId: CHANNEL_ID },
    select: { id: true, replyEnc: true, kind: true },
  });
  if (!row) throw new OpsRequestError(404, "Extraction not found", "NOT_FOUND");
  if (!row.replyEnc)
    throw new OpsRequestError(
      409,
      "The reply wasn't stored for this one (OPS_DATA_KEY wasn't set on the bot).",
      "NOT_AVAILABLE",
    );
  const reply = decryptPii(row.replyEnc);
  if (reply == null)
    throw new OpsRequestError(
      409,
      "The reply can't be decrypted with the current OPS_DATA_KEY.",
      "NOT_AVAILABLE",
    );
  await prisma.opsAuditLog.create({
    data: {
      actor: user.userId,
      email: user.email,
      action: "PII_VIEW_EXTRACTION",
      target: id,
      detail: { reason: why, kind: row.kind },
      ip,
    },
  });
  return { reply };
}
