-- Issued-ticket pictures the bot recorded (TDIS, 2026-12-24): when staff
-- delete one from WhatsApp, that ticket counts as voided. Row level security
-- on, no public API access.
CREATE TABLE "desk_ticket_pictures" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "pnr" TEXT NOT NULL,
    "airline" "AirlineKey" NOT NULL,
    "ticketNumbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "passengers" TEXT,
    "amount" DECIMAL(14,2),
    "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,
    "voidedAt" TIMESTAMP(3),
    "restoredAt" TIMESTAMP(3),

    CONSTRAINT "desk_ticket_pictures_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "desk_ticket_pictures_messageId_key" ON "desk_ticket_pictures"("messageId");
CREATE INDEX "desk_ticket_pictures_jobId_idx" ON "desk_ticket_pictures"("jobId");
CREATE INDEX "desk_ticket_pictures_voidedAt_idx" ON "desk_ticket_pictures"("voidedAt");

ALTER TABLE "desk_ticket_pictures" ENABLE ROW LEVEL SECURITY;
