import { PrismaClient, Prisma } from "@prisma/client";
import { outcomesBelow, type ConversationSeen, type MessageEventRow, type MonitoringStore, type OpsEventRow, type OutcomeUpdate, type ParticipantSeen } from "./types";

// Postgres (Supabase) persistence for monitoring, via the same Prisma
// schema as the main app (prisma/schema.prisma).
export class PrismaMonitoringStore implements MonitoringStore {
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
}
