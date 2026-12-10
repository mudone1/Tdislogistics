-- CreateTable
CREATE TABLE "wa_extractions" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "conversationKind" TEXT NOT NULL,
    "waMessageId" TEXT,
    "source" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "page" INTEGER,
    "kind" TEXT NOT NULL,
    "readable" BOOLEAN,
    "checkLevel" TEXT NOT NULL,
    "checkNotes" TEXT[],
    "passengerCount" INTEGER NOT NULL DEFAULT 0,
    "hasPnr" BOOLEAN NOT NULL DEFAULT false,
    "hasTicketNumber" BOOLEAN NOT NULL DEFAULT false,
    "hasDateOfBirth" BOOLEAN NOT NULL DEFAULT false,
    "replied" BOOLEAN NOT NULL DEFAULT false,
    "replyEnc" TEXT,
    "error" TEXT,
    "durationMs" INTEGER,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reviewStatus" TEXT NOT NULL DEFAULT 'NOT_NEEDED',
    "reviewReason" TEXT,
    "reviewedBy" TEXT,
    "reviewedByEmail" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,

    CONSTRAINT "wa_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wa_extractions_channelId_occurredAt_idx" ON "wa_extractions"("channelId", "occurredAt");

-- CreateIndex
CREATE INDEX "wa_extractions_channelId_reviewStatus_occurredAt_idx" ON "wa_extractions"("channelId", "reviewStatus", "occurredAt");

