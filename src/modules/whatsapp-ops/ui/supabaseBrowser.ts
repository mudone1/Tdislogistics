"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Browser Supabase client, used ONLY for ops-dashboard sign-in. The access
// token it issues is what /api/ops/* verifies on the server.
let client: SupabaseClient | null = null;

export function supabaseConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function getSupabase(): SupabaseClient {
  if (!client) {
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: "tdis-ops-auth" },
    });
  }
  return client;
}
