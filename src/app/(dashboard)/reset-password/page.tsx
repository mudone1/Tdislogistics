"use client";

import { useEffect, useState } from "react";
import { getSupabase, supabaseConfigured } from "@/modules/whatsapp-ops/ui/supabaseBrowser";
import "@/components/layout/staffLogin.css";
import Snowfall from "@/components/layout/Snowfall";

// Opened from the "Reset your password" email. The link carries a one-time
// recovery session (Supabase puts it in the address); with it the person sets
// a new password, then goes back to where they asked for the reset.
export default function ResetPasswordPage() {
  const [ready, setReady] = useState<"waiting" | "yes" | "no">("waiting");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; info: boolean } | null>(null);
  const [done, setDone] = useState(false);
  const [next, setNext] = useState("/back-office");

  useEffect(() => {
    const n = new URLSearchParams(window.location.search).get("next");
    if (n === "/whatsapp-control" || n === "/back-office") setNext(n);
    if (!supabaseConfigured()) return setReady("no");
    const supabase = getSupabase();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN" || event === "INITIAL_SESSION")) setReady("yes");
    });
    // The link may already have been read before the listener was added.
    supabase.auth.getSession().then(({ data: s }) => {
      if (s.session) setReady("yes");
    });
    const hashError = new URLSearchParams(window.location.hash.slice(1)).get("error_description");
    const timer = setTimeout(() => setReady((r) => (r === "waiting" ? "no" : r)), hashError ? 0 : 4000);
    return () => {
      data.subscription.unsubscribe();
      clearTimeout(timer);
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (password.length < 8) return setMessage({ text: "Use at least 8 characters.", info: false });
    if (password !== again) return setMessage({ text: "The two passwords don't match.", info: false });
    setBusy(true);
    const { error } = await getSupabase().auth.updateUser({ password });
    setBusy(false);
    if (error) return setMessage({ text: error.message, info: false });
    setDone(true);
  }

  return (
    <div className="sl-page">
      <Snowfall />
      <div className="sl-top">
        <div className="sl-pattern" aria-hidden="true" />
        <img className="sl-logo" src="/images/Tdis_logo.jpeg" alt="TDIS" />
        <div className="sl-tagline">Reset password</div>
      </div>
      <div className="sl-sheet">
        <div className="sl-inner">
          {done ? (
            <>
              <h1 className="sl-title">Password changed</h1>
              <p className="sl-sub">You&apos;re signed in with your new password.</p>
              <a className="sl-submit" href={next} style={{ display: "block", textAlign: "center", textDecoration: "none", marginTop: 24 }}>
                Continue
              </a>
            </>
          ) : ready === "no" ? (
            <>
              <h1 className="sl-title">Link expired</h1>
              <p className="sl-sub">This reset link has expired or was already used. Ask for a new one with &ldquo;Forgot password?&rdquo; on the sign-in page.</p>
              <a className="sl-submit" href={next} style={{ display: "block", textAlign: "center", textDecoration: "none", marginTop: 24 }}>
                Back to sign in
              </a>
            </>
          ) : ready === "waiting" ? (
            <p className="sl-sub">Checking your link…</p>
          ) : (
            <>
              <h1 className="sl-title">New password</h1>
              <p className="sl-sub">Choose a new password for your TDIS account.</p>
              {message && <div className={`sl-msg ${message.info ? "info" : "error"}`}>{message.text}</div>}
              <form className="sl-form" onSubmit={submit}>
                <label className="sl-field">
                  <input
                    type={show ? "text" : "password"}
                    placeholder="New password"
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button type="button" className="sl-eye" onClick={() => setShow((v) => !v)}>
                    {show ? "Hide" : "Show"}
                  </button>
                </label>
                <label className="sl-field">
                  <input
                    type={show ? "text" : "password"}
                    placeholder="Type it again"
                    autoComplete="new-password"
                    required
                    value={again}
                    onChange={(e) => setAgain(e.target.value)}
                  />
                </label>
                <button className="sl-submit" type="submit" disabled={busy}>
                  {busy ? "Please wait…" : "Save new password"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
