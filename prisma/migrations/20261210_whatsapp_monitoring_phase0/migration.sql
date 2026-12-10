-- CreateTable
CREATE TABLE "wa_channels" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "displayNumberMasked" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_conversations" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT,
    "phoneEnc" TEXT,
    "phoneMasked" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "optedOutAt" TIMESTAMP(3),

    CONSTRAINT "wa_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_participants" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "displayName" TEXT,
    "phoneEnc" TEXT,
    "phoneMasked" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_message_events" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "conversationKind" TEXT NOT NULL,
    "participantJid" TEXT,
    "waMessageId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "workflow" TEXT,
    "outcome" TEXT NOT NULL,
    "outcomeReason" TEXT,
    "inReplyToId" TEXT,
    "isAutomated" BOOLEAN NOT NULL DEFAULT true,
    "textHash" TEXT,
    "errorDetail" TEXT,
    "latencyMs" INTEGER,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_message_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_ops_events" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "chatJid" TEXT,
    "waMessageId" TEXT,
    "workflow" TEXT,
    "detail" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_ops_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_audit_logs" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "email" TEXT,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "detail" JSONB,
    "ip" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wa_conversations_channelId_kind_lastSeenAt_idx" ON "wa_conversations"("channelId", "kind", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "wa_conversations_channelId_chatJid_key" ON "wa_conversations"("channelId", "chatJid");

-- CreateIndex
CREATE UNIQUE INDEX "wa_participants_channelId_jid_key" ON "wa_participants"("channelId", "jid");

-- CreateIndex
CREATE INDEX "wa_message_events_channelId_occurredAt_idx" ON "wa_message_events"("channelId", "occurredAt");

-- CreateIndex
CREATE INDEX "wa_message_events_channelId_chatJid_occurredAt_idx" ON "wa_message_events"("channelId", "chatJid", "occurredAt");

-- CreateIndex
CREATE INDEX "wa_message_events_channelId_inReplyToId_idx" ON "wa_message_events"("channelId", "inReplyToId");

-- CreateIndex
CREATE UNIQUE INDEX "wa_message_events_channelId_waMessageId_direction_key" ON "wa_message_events"("channelId", "waMessageId", "direction");

-- CreateIndex
CREATE INDEX "wa_ops_events_channelId_occurredAt_idx" ON "wa_ops_events"("channelId", "occurredAt");

-- CreateIndex
CREATE INDEX "wa_ops_events_channelId_type_occurredAt_idx" ON "wa_ops_events"("channelId", "type", "occurredAt");

-- CreateIndex
CREATE INDEX "ops_audit_logs_at_idx" ON "ops_audit_logs"("at");

-- CreateIndex
CREATE INDEX "ops_audit_logs_actor_at_idx" ON "ops_audit_logs"("actor", "at");

