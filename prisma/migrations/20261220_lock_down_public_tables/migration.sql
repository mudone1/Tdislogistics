-- Close the public Supabase REST API to every table.
--
-- Supabase exposes the "public" schema at <project>/rest/v1, and the public
-- key for it ships in the website's browser code. Row level security was off
-- and the anon/authenticated roles had full read and write, so anyone with
-- that key could use the tables directly.
--
-- The website, bot and connector are unaffected: they reach these tables only
-- through Prisma as "postgres", which owns them and bypasses row level
-- security. Supabase sign-in uses the "auth" schema, which is not touched.
-- No policies are created on purpose: no policy means no API access.
--
-- All or nothing: any failure (including a table busy for over 5 seconds)
-- undoes everything, and it can simply be run again. Undo: rollback.sql.
--
--   npx prisma db execute --schema prisma/schema.prisma --file <this file>

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Take the API roles' access away, now and for tables created later.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- 2. Row level security as the second lock (wa_alerts already has it). A new
-- table needs its own ENABLE ROW LEVEL SECURITY line in its migration.
ALTER TABLE public."airline_balance_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_connector_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_daily_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_deposits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_opening_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_sync_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_sync_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_worker_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."app_config" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."app_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."booking_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."domestic_route_observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."domestic_route_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_airlines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_daily_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_replies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."enugu_worker_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."flight_search_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ops_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pnr_verifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."report_duplicate_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_report_analytics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_daily_performance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_sales" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_airline_account_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_airline_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_bookings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."voice_takes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_channels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_control_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_extractions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_message_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_ops_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_participants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_reply_templates" ENABLE ROW LEVEL SECURITY;

-- 3. Refuse to finish if any table is still open.
DO $$
DECLARE
  still_open text;
BEGIN
  SELECT string_agg(c.relname::text, ', ' ORDER BY c.relname) INTO still_open
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r', 'p')
    AND (
      NOT c.relrowsecurity
      OR has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    );
  IF still_open IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing was changed. Tables still open: %', still_open;
  END IF;
END
$$;

COMMIT;
