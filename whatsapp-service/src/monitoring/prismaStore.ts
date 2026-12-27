import { PrismaClient, Prisma } from "@prisma/client";
import type { ControlRow, ControlScope, ControlStateValue } from "./control";
import type { HoldItem } from "./gateway";
import type { OutboxItem, OutboxStore } from "./outbox";
import type { Workflow } from "./types";
import type { ExtractionRow } from "./extraction";
import { outcomesBelow, type ConversationSeen, type MessageEventRow, type MonitoringStore, type OpsEventRow, type OutcomeUpdate, type ParticipantSeen } from "./types";

// Postgres (Supabase) persistence for monitoring, via the same Prisma
// schema as the main app (prisma/schema.prisma).
export class PrismaMonitoringStore implements MonitoringStore, OutboxStore {
  constructor(private readonly db: PrismaClient) {}

  async ensureChannel(channelId: string, provider: string): Promise<void> {
    await this.db.waChannel.upsert({ where: { id: channelId }, create: { id: channelId, provider }, update: {} });
  }

  async insertMessageEvents(rows: MessageEventRow[]): Promise<void> {
    if (!rows.length) return;
    await this.db.waMessageEvent.createMany({ data: rows, skipDuplicates: true });
  }

  async applyOutcomeUpdates(updates: OutcomeUpdate[]): Promise<void> {
    for (const u of updates) {
      await this.db.waMessageEvent.updateMany({
        where: {
          channelId: u.channelId,
          waMessageId: u.waMessageId,
          direction: u.direction,
          outcome: { in: outcomesBelow(u.outcome, u.direction) },
        },
        data: {
          outcome: u.outcome,
          ...(u.outcomeReason ? { outcomeReason: u.outcomeReason } : {}),
          ...(u.errorDetail ? { errorDetail: u.errorDetail } : {}),
        },
      });
    }
  }

  async upsertConversations(rows: ConversationSeen[]): Promise<void> {
    for (const c of rows) {
      await this.db.waConversation.upsert({
        where: { channelId_chatJid: { channelId: c.channelId, chatJid: c.chatJid } },
        create: {
          channelId: c.channelId,
          chatJid: c.chatJid,
          kind: c.kind,
          title: c.title,
          phoneEnc: c.phoneEnc,
          phoneMasked: c.phoneMasked,
          firstSeenAt: c.seenAt,
          lastSeenAt: c.seenAt,
        },
        update: {
          lastSeenAt: c.seenAt,
          ...(c.title ? { title: c.title } : {}),
          ...(c.phoneEnc ? { phoneEnc: c.phoneEnc } : {}),
          ...(c.phoneMasked ? { phoneMasked: c.phoneMasked } : {}),
        },
      });
    }
  }

  async upsertParticipants(rows: ParticipantSeen[]): Promise<void> {
    for (const p of rows) {
      await this.db.waParticipant.upsert({
        where: { channelId_jid: { channelId: p.channelId, jid: p.jid } },
        create: {
          channelId: p.channelId,
          jid: p.jid,
          displayName: p.displayName,
          phoneEnc: p.phoneEnc,
          phoneMasked: p.phoneMasked,
          firstSeenAt: p.seenAt,
          lastSeenAt: p.seenAt,
        },
        update: {
          lastSeenAt: p.seenAt,
          ...(p.displayName ? { displayName: p.displayName } : {}),
          ...(p.phoneEnc ? { phoneEnc: p.phoneEnc } : {}),
          ...(p.phoneMasked ? { phoneMasked: p.phoneMasked } : {}),
        },
      });
    }
  }

  async insertOpsEvents(rows: OpsEventRow[]): Promise<void> {
    if (!rows.length) return;
    await this.db.waOpsEvent.createMany({
      data: rows.map((r) => ({ ...r, detail: r.detail === null ? Prisma.JsonNull : (r.detail as Prisma.InputJsonValue) })),
    });
  }

  async hasInboundEvent(channelId: string, waMessageId: string): Promise<boolean> {
    const row = await this.db.waMessageEvent.findUnique({
      where: { channelId_waMessageId_direction: { channelId, waMessageId, direction: "IN" } },
      select: { id: true },
    });
    return row !== null;
  }

  /** A message this number's bot sent in this chat. */
  async sentEventAt(channelId: string, chatJid: string, waMessageId: string): Promise<Date | null> {
    const row = await this.db.waMessageEvent.findUnique({
      where: { channelId_waMessageId_direction: { channelId, waMessageId, direction: "OUT" } },
      select: { chatJid: true, occurredAt: true },
    });
    return row?.chatJid === chatJid ? row.occurredAt : null;
  }

  async setOptedOut(channelId: string, chatJid: string, at: Date): Promise<void> {
    await this.db.waConversation.updateMany({ where: { channelId, chatJid }, data: { optedOutAt: at } });
  }

  async heartbeat(channelId: string, connectionState: string, processStartedAt: Date): Promise<void> {
    await this.db.waChannel.update({ where: { id: channelId }, data: { lastHeartbeatAt: new Date(), connectionState, processStartedAt } });
  }

  async loadReplyTemplates(channelId: string): Promise<{ key: string; text: string }[]> {
    return this.db.waReplyTemplate.findMany({ where: { channelId }, select: { key: true, text: true } });
  }

  async insertExtraction(row: ExtractionRow): Promise<void> {
    await this.db.waExtraction.create({ data: row });
  }

  async loadControlStates(channelId: string): Promise<ControlRow[]> {
    const rows = await this.db.waControlState.findMany({ where: { channelId } });
    return rows.map((r) => ({
      scope: r.scope as ControlScope,
      state: r.state as ControlStateValue,
      reason: r.reason,
      changedAt: r.changedAt.toISOString(),
      version: r.version,
    }));
  }

  async holdOutbox(channelId: string, item: HoldItem, dedupeKey: string): Promise<void> {
    await this.db.waOutbox.createMany({
      data: [
        {
          channelId,
          chatJid: item.chatJid,
          workflow: item.workflow,
          inReplyToId: item.inReplyToId,
          payload: { kind: "text", text: item.text },
          dedupeKey,
          priority: item.priority,
          expiresAt: item.expiresAt,
        },
      ],
      skipDuplicates: true, // the same message held twice is kept once
    });
  }

  async claimNextOutbox(channelId: string, pausedWorkflows: Workflow[], now: Date): Promise<OutboxItem | null> {
    await this.db.waOutbox.updateMany({
      where: { channelId, status: "HELD", expiresAt: { lte: now } },
      data: { status: "DISCARDED_EXPIRED", decidedAt: now, decisionReason: "expired_while_held" },
    });
    const next = await this.db.waOutbox.findFirst({
      where: { channelId, status: "HELD", workflow: { notIn: pausedWorkflows } },
      orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
    });
    if (!next) return null;
    const claimed = await this.db.waOutbox.updateMany({ where: { id: next.id, status: "HELD" }, data: { status: "SENDING", decidedAt: now } });
    if (claimed.count !== 1) return null; // someone else took it
    const payload = next.payload as { kind?: string; text?: string; imageBase64?: string; pdfBase64?: string; fileName?: string };
    return {
      id: next.id,
      chatJid: next.chatJid,
      workflow: next.workflow as Workflow,
      inReplyToId: next.inReplyToId,
      text: payload.text ?? "",
      ...(payload.kind === "partner_news" ? { partnerNews: true } : {}),
      ...(payload.pdfBase64 ? { pdf: { buffer: Buffer.from(payload.pdfBase64, "base64"), fileName: payload.fileName ?? "TDIS.pdf" } } : {}),
      ...(payload.imageBase64 ? { image: Buffer.from(payload.imageBase64, "base64") } : {}),
      expiresAt: next.expiresAt,
    };
  }

  async finishOutbox(id: string, status: "SENT" | "FAILED" | "DISCARDED_EXPIRED", reason: string | null): Promise<void> {
    await this.db.waOutbox.update({ where: { id }, data: { status, decidedAt: new Date(), decisionReason: reason } });
  }

  async failInterruptedOutbox(channelId: string, olderThan: Date): Promise<number> {
    const r = await this.db.waOutbox.updateMany({
      where: { channelId, status: "SENDING", decidedAt: { lt: olderThan } },
      data: { status: "FAILED", decisionReason: "interrupted_by_restart" },
    });
    return r.count;
  }
}
