-- Undo migration.sql: puts back exactly what was there on 2026-12-20.
--
-- WARNING: this reopens every table to anyone holding the public key. Use it
-- only if something broke, and only until the cause is found. wa_alerts keeps
-- its row level security, which its own migration turned on.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public."airline_balance_history" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_connector_settings" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_daily_metrics" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_deposits" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_opening_balances" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_sync_logs" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_sync_runs" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_wallets" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."airline_worker_slots" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."app_config" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."app_notifications" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."booking_jobs" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_messages" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_sessions" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."domestic_route_observations" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."domestic_route_overrides" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_airlines" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_audit_logs" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_cases" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_daily_reports" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_recipients" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_replies" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."email_templates" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."enugu_worker_slots" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."flight_search_records" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."ops_audit_logs" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."pnr_verifications" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."report_duplicate_history" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_report_analytics" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_reports" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_tickets" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_transactions" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_accounts" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_aliases" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_daily_performance" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_sales" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_airline_account_preferences" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_airline_credentials" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_bookings" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."voice_takes" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_channels" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_control_state" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_conversations" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_extractions" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_message_events" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_ops_events" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_outbox" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_participants" DISABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_reply_templates" DISABLE ROW LEVEL SECURITY;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;

COMMIT;
