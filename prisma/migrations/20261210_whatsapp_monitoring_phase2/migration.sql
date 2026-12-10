-- AlterTable
ALTER TABLE "wa_channels" ADD COLUMN     "connectionState" TEXT,
ADD COLUMN     "lastHeartbeatAt" TIMESTAMP(3),
ADD COLUMN     "processStartedAt" TIMESTAMP(3);

