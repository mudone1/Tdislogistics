"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { getSupabase, supabaseConfigured } from "./supabaseBrowser";
import { sendPasswordReset } from "@/modules/staff/ui/staffClient";
import { NAV, hrefFor, BASE_PATH } from "./nav";
import { lagosTime, relative } from "./format";
import type { OpsMe, OpsStatus } from "./types";

// ─── Context shared by every ops page ───
interface OpsContextValue {
  me: OpsMe;
  status: OpsStatus | null;
  statusError: string | null;
  refreshStatus: () => Promise<void>;
  // The WhatsApp number the pages are showing (main number by default).
  channel: string;
  setChannel: (id: string) => void;
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  download: (path: string) => Promise<void>;
}

const OpsContext = createContext<OpsContextValue | null>(null);
export function useOps(): OpsContextValue {
  const ctx = useContext(OpsContext);
  if (!ctx) throw new Error("useOps must be used inside OpsShell");
  return ctx;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
  }
}

// ─── Theme (light / dark) ───
function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState("light");
  useEffect(() => {
    const saved = localStorage.getItem("tdis-ops-theme");
    const initial = saved ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    setTheme(initial);
    document.documentElement.dataset.theme = initial;
  }, []);
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      localStorage.setItem("tdis-ops-theme", next);
      document.documentElement.dataset.theme = next;
      return next;
    });
  }, []);
  return [theme, toggle];
}

export default function OpsShell({ children }: { children: ReactNode }) {
  const [theme, toggleTheme] = useTheme();
  if (!supabaseConfigured()) return <NotConfigured theme={theme} toggleTheme={toggleTheme} />;
  return (
    <AuthGate theme={theme} toggleTheme={toggleTheme}>
      {children}
    </AuthGate>
  );
}

// ─── Sign-in ───
function AuthGate({ children, theme, toggleTheme }: { children: ReactNode; theme: string; toggleTheme: () => void }) {
  const supabase = getSupabase();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [me, setMe] = useState<OpsMe | null>(null);
  const [denied, setDenied] = useState<{ message: string; userId: string | null } | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    setMe(null);
    setDenied(null);
    if (!session) return;
    fetch("/api/ops/whatsapp/me", { headers: { authorization: `Bearer ${session.access_token}` } })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (res.ok) setMe(body as OpsMe);
        else setDenied({ message: body.error ?? `Error ${res.status}`, userId: session.user?.id ?? null });
      })
      .catch((err) => setDenied({ message: String(err), userId: null }));
  }, [session]);

  if (session === undefined) return <CenteredCard theme={theme} toggleTheme={toggleTheme}><p className="muted">Loading…</p></CenteredCard>;
  if (!session) return <SignIn theme={theme} toggleTheme={toggleTheme} />;
  if (denied) {
    return (
      <CenteredCard theme={theme} toggleTheme={toggleTheme}>
        <h1>Access not granted</h1>
        <p>{denied.message}</p>
        {denied.userId && (
          <p className="muted small">
            Signed in as {session.user?.email}. To grant access, add this Supabase user ID to <code>OPS_ADMIN_USER_IDS</code> (or{" "}
            <code>OPS_VIEWER_USER_IDS</code>): <code className="select-all">{denied.userId}</code>
          </p>
        )}
        <button className="btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </CenteredCard>
    );
  }
  if (!me) return <CenteredCard theme={theme} toggleTheme={toggleTheme}><p className="muted">Checking access…</p></CenteredCard>;

  return (
    <Dashboard me={me} session={session} theme={theme} toggleTheme={toggleTheme}>
      {children}
    </Dashboard>
  );
}

function SignIn({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function forgot() {
    setError(null);
    setNotice(null);
    setBusy(true);
    const sent = await sendPasswordReset(email, "/whatsapp-control");
    setBusy(false);
    if (sent.ok) setNotice(`If ${email.trim()} has an account, a reset link is on its way. Check the inbox (and spam).`);
    else setError(sent.error ?? "Couldn't send the link.");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) setError(error.message);
    setBusy(false);
  }

  return (
    <CenteredCard theme={theme} toggleTheme={toggleTheme}>
      <h1>WhatsApp Operations</h1>
      <p className="muted">Sign in with your TDIS operations account.</p>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        {notice && <p className="muted" role="status">{notice}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Please wait…" : "Sign in"}</button>
        <button className="btn btn-ghost btn-small" type="button" onClick={forgot} disabled={busy}>Forgot password?</button>
      </form>
    </CenteredCard>
  );
}

function NotConfigured({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  return (
    <CenteredCard theme={theme} toggleTheme={toggleTheme}>
      <h1>WhatsApp Operations</h1>
      <p>Sign-in isn&apos;t configured on this deployment yet.</p>
      <ol className="small setup-list">
        <li>Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> (Supabase → Project Settings → API).</li>
        <li>Create the admin user in Supabase → Authentication → Users, and put their user ID in <code>OPS_ADMIN_USER_IDS</code>.</li>
        <li>Make sure the monitoring tables exist (see docs/whatsapp-monitoring/ARCHITECTURE.md §13).</li>
        <li>Restart the app.</li>
      </ol>
    </CenteredCard>
  );
}

function CenteredCard({ children, theme, toggleTheme }: { children: ReactNode; theme: string; toggleTheme: () => void }) {
  return (
    <div className="centered">
      <div className="brand-row">
        <span className="brand-mark">TDIS</span>
        <ThemeButton theme={theme} toggleTheme={toggleTheme} />
      </div>
      <div className="card auth-card">{children}</div>
    </div>
  );
}

function ThemeButton({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  return (
    <button className="btn btn-ghost btn-small" onClick={toggleTheme} aria-label="Toggle light/dark theme">
      {theme === "dark" ? "☀ Light" : "☾ Dark"}
    </button>
  );
}

// ─── Signed-in layout ───
function Dashboard({ me, session, children, theme, toggleTheme }: { me: OpsMe; session: Session; children: ReactNode; theme: string; toggleTheme: () => void }) {
  const pathname = usePathname();
  const [status, setStatus] = useState<OpsStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [channel, setChannelState] = useState<string>(() => (typeof window !== "undefined" && localStorage.getItem("ops-channel")) || "primary");
  const setChannel = useCallback((id: string) => {
    localStorage.setItem("ops-channel", id);
    setChannelState(id);
    setStatus(null);
  }, []);
  const tokenRef = useRef(session.access_token);
  tokenRef.current = session.access_token;

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(path, {
      ...init,
      headers: { ...(init.headers ?? {}), authorization: `Bearer ${tokenRef.current}`, "content-type": "application/json" },
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) await getSupabase().auth.signOut();
    if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.code);
    return body as T;
  }, []);

  // File downloads need the bearer token too, so fetch then save the blob.
  const download = useCallback(async (path: string) => {
    const res = await fetch(path, { headers: { authorization: `Bearer ${tokenRef.current}` } });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error ?? `Download failed (${res.status})`, body.code);
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "export.csv";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api<OpsStatus>(`/api/ops/whatsapp/status?channel=${encodeURIComponent(channel)}`));
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
  }, [api, channel]);

  useEffect(() => {
    void refreshStatus();
    const t = setInterval(() => void refreshStatus(), 5000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  const ctx = useMemo(
    () => ({ me, status, statusError, refreshStatus, channel, setChannel, api, download }),
    [me, status, statusError, refreshStatus, channel, setChannel, api, download]
  );
  const active = (slug: string) => (slug ? pathname?.startsWith(hrefFor(slug)) : pathname === BASE_PATH);

  return (
    <OpsContext.Provider value={ctx}>
      <div className="shell">
        <aside className={`sidebar ${navOpen ? "open" : ""}`}>
          <div className="sidebar-brand">
            <span className="brand-mark">TDIS</span>
            <span className="brand-sub">WhatsApp Operations</span>
          </div>
          <nav>
            {NAV.map((item) => (
              <Link key={item.slug} href={hrefFor(item.slug)} className={`nav-item ${active(item.slug) ? "active" : ""} ${item.slug === "controls" ? "nav-danger" : ""}`} onClick={() => setNavOpen(false)}>
                <span>{item.label}</span>
                {item.phase > 4 && <span className="nav-phase">P{item.phase}</span>}
              </Link>
            ))}
          </nav>
          <div className="sidebar-foot small">
            <div className="muted">{me.email}</div>
            <div className="muted">{me.role === "ops_admin" ? "Administrator" : "Viewer (read-only)"}</div>
            <div className="row gap-s">
              <ThemeButton theme={theme} toggleTheme={toggleTheme} />
              <button className="btn btn-ghost btn-small" onClick={() => getSupabase().auth.signOut()}>Sign out</button>
            </div>
          </div>
        </aside>
        <div className="main">
          <StatusStrip onMenu={() => setNavOpen((o) => !o)} />
          <main className="content">{children}</main>
          <footer className="footnote small muted">
            This bot uses Baileys, an unofficial WhatsApp Web client. The indicators here are TDIS&apos;s own; WhatsApp&apos;s enforcement systems are not public, and nothing here can confirm or guarantee the number&apos;s standing. All times Africa/Lagos.
          </footer>
        </div>
      </div>
    </OpsContext.Provider>
  );
}

const CONNECTION_LABEL: Record<string, string> = {
  CONNECTED: "Connected",
  DISCONNECTED: "Disconnected",
  NEEDS_PAIRING: "Needs QR pairing",
  UNKNOWN: "No data yet",
};

function StatusStrip({ onMenu }: { onMenu: () => void }) {
  const { status, statusError, channel, setChannel } = useOps();
  const bot = status?.bot.state;
  const botTone = !bot ? "neutral" : bot === "RUNNING" ? "ok" : bot === "PARTIALLY_PAUSED" ? "warn" : "danger";
  const botLabel = !bot ? "—" : bot === "RUNNING" ? "Running" : bot === "PARTIALLY_PAUSED" ? `${status!.bot.pausedWorkflows.length} workflow(s) paused` : bot === "SUSPENDED_AUTO" ? "Suspended (automatic)" : "PAUSED";
  const conn = status?.connection.state ?? "UNKNOWN";
  const connTone = conn === "CONNECTED" ? "ok" : conn === "UNKNOWN" ? "neutral" : "danger";

  return (
    <header className="strip">
      <button className="btn btn-ghost btn-small menu-btn" onClick={onMenu} aria-label="Menu">☰</button>
      <div className="strip-item">
        <span className="strip-label">Number</span>
        {status && status.channels.length > 1 ? (
          <select className="input input-small" value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="WhatsApp number">
            {status.channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="small">{status?.channels.find((c) => c.id === channel)?.label ?? "Main number"}</span>
        )}
      </div>
      <div className="strip-item">
        <span className="strip-label">WhatsApp</span>
        <span className={`pill pill-${connTone}`}>{CONNECTION_LABEL[conn]}</span>
        {status?.connection.since && <span className="muted small">since {lagosTime(status.connection.since)}</span>}
      </div>
      <div className="strip-item">
        <span className="strip-label">Bot</span>
        <span className={`pill pill-${botTone}`}>{botLabel}</span>
      </div>
      <div className="strip-item">
        <span className="strip-label">Risk</span>
        {status?.risk ? (
          <Link
            href={hrefFor("risk")}
            className={`pill pill-${!status.risk.severity || status.risk.severity === "LOW" ? "ok" : status.risk.severity === "MEDIUM" ? "warn" : "danger"}`}
          >
            {status.risk.severity ? `${status.risk.severity.charAt(0)}${status.risk.severity.slice(1).toLowerCase()} · ${status.risk.open} open` : "Normal"}
          </Link>
        ) : (
          <span className="pill pill-neutral" title="The bot hasn't reported its checks in the last 5 minutes">No data</span>
        )}
      </div>
      <div className="strip-spacer" />
      {statusError ? <span className="error-text small">{statusError}</span> : status && <span className="muted small">Updated {relative(status.generatedAt)}</span>}
      <Link href={hrefFor("controls")} className={`btn btn-small ${bot && bot !== "RUNNING" && bot !== "PARTIALLY_PAUSED" ? "btn-ok" : "btn-danger"}`}>
        {bot && bot !== "RUNNING" && bot !== "PARTIALLY_PAUSED" ? "Paused — review" : "Emergency controls"}
      </Link>
    </header>
  );
}
