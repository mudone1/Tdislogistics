-- Auction (TDIS, 2027-01-02): staff-approved bidders, lots, bids and alerts.
-- New tables only; nothing existing changes. Row level security on, no public
-- API access: the site reaches these through Prisma.

-- CreateTable
CREATE TABLE "auction_bidders" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "approvedBy" TEXT NOT NULL,
    "approvedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_bidders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_join_codes" (
    "codeHash" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_join_codes_pkey" PRIMARY KEY ("codeHash")
);

-- CreateTable
CREATE TABLE "auction_sessions" (
    "tokenHash" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_sessions_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "auction_photos" (
    "id" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_lots" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "facts" JSONB NOT NULL,
    "category" TEXT NOT NULL,
    "start" INTEGER NOT NULL,
    "step" INTEGER NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "photoId" TEXT,
    "topAmount" INTEGER,
    "topBidderId" TEXT,
    "bidCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auction_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_bids" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_watches" (
    "lotId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,

    CONSTRAINT "auction_watches_pkey" PRIMARY KEY ("lotId","bidderId")
);

-- CreateTable
CREATE TABLE "auction_devices" (
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "early" BOOLEAN NOT NULL DEFAULT true,
    "minute" BOOLEAN NOT NULL DEFAULT true,
    "outbid" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_devices_pkey" PRIMARY KEY ("endpoint")
);

-- CreateTable
CREATE TABLE "auction_alerts" (
    "key" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auction_alerts_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "auction_bidders_phone_key" ON "auction_bidders"("phone");

-- CreateIndex
CREATE INDEX "auction_join_codes_bidderId_idx" ON "auction_join_codes"("bidderId");

-- CreateIndex
CREATE INDEX "auction_sessions_bidderId_idx" ON "auction_sessions"("bidderId");

-- CreateIndex
CREATE INDEX "auction_lots_status_endsAt_idx" ON "auction_lots"("status", "endsAt");

-- CreateIndex
CREATE INDEX "auction_bids_bidderId_idx" ON "auction_bids"("bidderId");

-- CreateIndex
CREATE UNIQUE INDEX "auction_bids_lotId_amount_key" ON "auction_bids"("lotId", "amount");

-- CreateIndex
CREATE INDEX "auction_devices_bidderId_idx" ON "auction_devices"("bidderId");

-- AddForeignKey
ALTER TABLE "auction_join_codes" ADD CONSTRAINT "auction_join_codes_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "auction_bidders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_sessions" ADD CONSTRAINT "auction_sessions_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "auction_bidders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_lots" ADD CONSTRAINT "auction_lots_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "auction_photos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_lots" ADD CONSTRAINT "auction_lots_topBidderId_fkey" FOREIGN KEY ("topBidderId") REFERENCES "auction_bidders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "auction_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "auction_bidders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_watches" ADD CONSTRAINT "auction_watches_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "auction_lots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_watches" ADD CONSTRAINT "auction_watches_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "auction_bidders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_devices" ADD CONSTRAINT "auction_devices_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "auction_bidders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "auction_bidders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_join_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_bids" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_watches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auction_alerts" ENABLE ROW LEVEL SECURITY;
