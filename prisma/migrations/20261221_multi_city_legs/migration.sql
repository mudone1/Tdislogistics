-- Multi-city holds (TDIS, 2026-12-21): every journey of one booking,
-- [{origin, destination, date, time}], in order. Null for one-way and round trips.
ALTER TABLE "booking_jobs" ADD COLUMN IF NOT EXISTS "legs" JSONB;
