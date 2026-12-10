-- CreateTable
CREATE TABLE "wa_control_state" (
    "channelId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'RUNNING',
    "reason" TEXT,
    "incidentId" TEXT,
    "changedBy" TEXT NOT NULL DEFAULT 'system',
    "changedByEmail" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,
    "autoRecoveryAllowed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "wa_control_state_pkey" PRIMARY KEY ("channelId","scope")
);

-- CreateTable
CREATE TABLE "wa_outbox" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "workflow" TEXT NOT NULL,
    "inReplyToId" TEXT,
    "payload" JSONB NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 5,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,

    CONSTRAINT "wa_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wa_outbox_channelId_status_priority_createdAt_idx" ON "wa_outbox"("channelId", "status", "priority", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "wa_outbox_channelId_dedupeKey_key" ON "wa_outbox"("channelId", "dedupeKey");

