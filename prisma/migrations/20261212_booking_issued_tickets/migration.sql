-- WhatsApp booking desk: group name and issued-ticket details on bot bookings. Additive only.
ALTER TABLE "booking_jobs" ADD COLUMN IF NOT EXISTS "groupName" TEXT;
ALTER TABLE "booking_jobs" ADD COLUMN IF NOT EXISTS "issuedAmount" DECIMAL(14,2);
ALTER TABLE "booking_jobs" ADD COLUMN IF NOT EXISTS "issuedPassengers" TEXT;
