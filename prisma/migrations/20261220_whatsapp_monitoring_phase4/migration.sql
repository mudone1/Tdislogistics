-- CreateTable
CREATE TABLE "wa_alerts" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "detector" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "workflow" TEXT,
    "observed" TEXT[],
    "inferred" TEXT,
    "action" TEXT,
    "openKey" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedByEmail" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,
    "resolvedByEmail" TEXT,
    "note" TEXT,
    "suspendedScope" TEXT,

    CONSTRAINT "wa_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_alerts_openKey_key" ON "wa_alerts"("openKey");

-- CreateIndex
CREATE INDEX "wa_alerts_channelId_status_idx" ON "wa_alerts"("channelId", "status");

-- CreateIndex
CREATE INDEX "wa_alerts_channelId_openedAt_idx" ON "wa_alerts"("channelId", "openedAt");

-- Only the bot and the website's server read this table, never the public API.
ALTER TABLE "wa_alerts" ENABLE ROW LEVEL SECURITY;
