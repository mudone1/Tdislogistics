"use client";
import type { Session } from "@supabase/supabase-js";
import { getSupabase, supabaseConfigured } from "@/modules/whatsapp-ops/ui/supabaseBrowser";

// Browser side of staff sign-in: Supabase Auth for the password, then the
// staff_accounts row (/api/staff/me) for name, approval and admin rights.

export interface StaffProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  isAdmin: boolean;
}

export type StaffSignInResult =
  | { ok: true; staff: StaffProfile }
  | { ok: false; error: string; info?: boolean; needsProfile?: boolean };

async function token(): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  const { data } = await getSupabase().auth.getSession();
  return data.session?.access_token ?? null;
}

/** fetch() with the signed-in staff member's token. */
export async function staffFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const t = await token();
  const headers = new Headers(init.headers);
  if (t) headers.set("Authorization", `Bearer ${t}`);
  // A form sets its own type, with the boundary.
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(path, { ...init, headers });
}

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

// After Supabase sign-in: load the staff account, creating it from the names
// given at sign-up (kept in the Supabase user's metadata) the first time.
async function resolveStaff(session: Session): Promise<StaffSignInResult> {
  let res = await staffFetch("/api/staff/me");
  if (res.status === 404) {
    const meta = (session.user.user_metadata ?? {}) as { first_name?: string; last_name?: string };
    // Signed in, but no names on record (an account made before staff
    // sign-up, e.g. the WhatsApp dashboard one): ask for them once.
    if (!meta.first_name || !meta.last_name) {
      return { ok: false, needsProfile: true, info: true, error: "Add your name to finish setting up your account." };
    }
    res = await staffFetch("/api/staff/me", {
      method: "POST",
      body: JSON.stringify({ firstName: meta.first_name, lastName: meta.last_name }),
    });
  }
  if (!res.ok) return { ok: false, error: await errorText(res, "Couldn't load your staff account") };
  const { staff } = (await res.json()) as { staff: StaffProfile };
  if (staff.status === "REJECTED") return { ok: false, error: "This account wasn't approved. Ask an admin." };
  if (staff.status === "PENDING" && !staff.isAdmin) {
    return { ok: false, info: true, error: `Thanks ${staff.firstName}, your account is waiting for an admin to approve it.` };
  }
  return { ok: true, staff };
}

function notConfigured(): StaffSignInResult {
  return { ok: false, error: "Sign-in isn't set up on this site yet." };
}

export async function staffSignIn(email: string, password: string): Promise<StaffSignInResult> {
  if (!supabaseConfigured()) return notConfigured();
  const { data, error } = await getSupabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error || !data.session) {
    const msg = error?.message ?? "";
    return { ok: false, error: /confirm/i.test(msg) ? "Confirm your email first — check your inbox." : "Wrong email or password." };
  }
  const result = await resolveStaff(data.session);
  if (!result.ok && !result.needsProfile) await getSupabase().auth.signOut();
  return result;
}

/** Saves first and last name for a signed-in account that has none yet. */
export async function staffCompleteProfile(firstName: string, lastName: string): Promise<StaffSignInResult> {
  if (!supabaseConfigured()) return notConfigured();
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) return { ok: false, error: "Please sign in again." };
  await getSupabase()
    .auth.updateUser({ data: { first_name: firstName.trim(), last_name: lastName.trim() } })
    .catch(() => null);
  const res = await staffFetch("/api/staff/me", { method: "POST", body: JSON.stringify({ firstName, lastName }) });
  if (!res.ok) return { ok: false, error: await errorText(res, "Couldn't save your name") };
  const { staff } = (await res.json()) as { staff: StaffProfile };
  if (staff.status === "APPROVED" || staff.isAdmin) return { ok: true, staff };
  await getSupabase().auth.signOut();
  return { ok: false, info: true, error: `Thanks ${staff.firstName}, your account is waiting for an admin to approve it.` };
}

export async function staffSignUp(firstName: string, lastName: string, email: string, password: string): Promise<StaffSignInResult> {
  if (!supabaseConfigured()) return notConfigured();
  const status = (await fetch("/api/staff/signup-status").then((r) => r.json()).catch(() => ({ signupOpen: true }))) as { signupOpen: boolean };
  if (!status.signupOpen) return { ok: false, error: "Sign-up is closed. Ask an admin to add you." };
  const { data, error } = await getSupabase().auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    // The confirm link in the email opens the back office (the site's main
    // page is the public flight search). Supabase uses this only when the
    // address is in its Redirect URLs list, else its Site URL.
    options: { data: { first_name: firstName.trim(), last_name: lastName.trim() }, emailRedirectTo: `${window.location.origin}/back-office` },
  });
  if (error) {
    if (/registered|exists/i.test(error.message)) return { ok: false, error: "An account with this email already exists — sign in instead." };
    // Supabase refuses a second sign-up for the same email within about a minute.
    if (/after \d+ seconds|rate limit|too many/i.test(error.message)) {
      return { ok: false, info: true, error: "Your request was already sent. Check your email (and the spam folder) to confirm your address, then sign in. If nothing arrives in a few minutes, try again." };
    }
    return { ok: false, error: error.message };
  }
  if (!data.session) {
    return { ok: false, info: true, error: "Check your email to confirm your address, then sign in. An admin will approve your account." };
  }
  const result = await resolveStaff(data.session);
  if (!result.ok) await getSupabase().auth.signOut();
  return result;
}

/** The staff member still signed in from last time, if any. */
export async function staffRestore(): Promise<StaffProfile | null> {
  if (!supabaseConfigured()) return null;
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) return null;
  const result = await resolveStaff(data.session).catch(() => null);
  if (result?.ok) return result.staff;
  await getSupabase().auth.signOut();
  return null;
}

export async function staffSignOut(): Promise<void> {
  if (supabaseConfigured()) await getSupabase().auth.signOut().catch(() => {});
}

export async function staffSignupOpen(): Promise<boolean> {
  const status = (await fetch("/api/staff/signup-status").then((r) => r.json()).catch(() => ({ signupOpen: true }))) as { signupOpen: boolean };
  return status.signupOpen;
}

/**
 * Emails a reset link (Supabase, sent through Resend with the TDIS template).
 * The link opens /reset-password, then returns to `back`. Always reports
 * success, so the form doesn't tell anyone which emails have accounts.
 */
export async function sendPasswordReset(email: string, back: "/back-office" | "/whatsapp-control"): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Sign-in isn't set up on this site yet." };
  const address = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return { ok: false, error: "Type your email address first, then tap Forgot password." };
  const { error } = await getSupabase().auth.resetPasswordForEmail(address, {
    redirectTo: `${window.location.origin}/reset-password?next=${encodeURIComponent(back)}`,
  });
  if (error && /rate|seconds|too many/i.test(error.message)) return { ok: false, error: "Please wait a minute before asking for another link." };
  return { ok: true };
}
