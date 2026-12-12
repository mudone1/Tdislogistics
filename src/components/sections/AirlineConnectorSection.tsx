"use client";

import { useCallback, useEffect, useState } from "react";
import { staffFetch } from "@/modules/staff/ui/staffClient";
import "./airlineConnector.css";

// Each staff member's own agent-portal logins. The bot's booking control
// room lists staff by first name for the airlines they've saved here, and
// books on hold with the login of whoever is picked.

interface LoginRow {
  airline: string;
  airlineName: string;
  saved: boolean;
  username: string | null;
  status: string | null;
  lastError: string | null;
}

const LOGOS: Record<string, string> = {
  UNITED: "/airline-logos/unn_logo.svg",
  ENUGU: "/airline-logos/ea_logo.svg",
  RANO: "/airline-logos/rn_logo.svg",
  XEJET: "/airline-logos/xe_logo.svg",
  VALUEJET: "/airline-logos/vj_logo.svg",
};

function AirlineCard({ row, owner, onSaved }: { row: LoginRow; owner: string; onSaved: () => void }) {
  const [editing, setEditing] = useState(!row.saved);
  const [username, setUsername] = useState(row.username ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [logoOk, setLogoOk] = useState(true);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await staffFetch("/api/staff/airline-logins", {
      method: "POST",
      body: JSON.stringify({ airline: row.airline, username, password }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't save");
      return;
    }
    setPassword("");
    setEditing(false);
    onSaved();
  }

  async function remove() {
    if (!confirm(`Remove your ${row.airlineName} login? The bot won't list you for ${row.airlineName} bookings.`)) return;
    setBusy(true);
    await staffFetch(`/api/staff/airline-logins?airline=${row.airline}`, { method: "DELETE" });
    setBusy(false);
    setUsername("");
    setEditing(true);
    onSaved();
  }

  return (
    <div className={`ac-card ${row.saved ? "saved" : ""}`}>
      <div className="ac-card-head">
        {logoOk && LOGOS[row.airline] ? (
          <img className="ac-logo" src={LOGOS[row.airline]} alt="" onError={() => setLogoOk(false)} />
        ) : (
          <div className="ac-logo ac-logo-text">{row.airlineName.slice(0, 2).toUpperCase()}</div>
        )}
        <div className="ac-card-title">
          <div className="ac-airline">{row.airlineName}</div>
          <div className={`ac-status ${row.status === "ERROR" ? "err" : row.saved ? "ok" : ""}`}>
            {row.status === "ERROR" ? "Login failed last time" : row.saved ? `Saved as ${owner}` : "Not set"}
          </div>
        </div>
      </div>

      {row.status === "ERROR" && row.lastError && <div className="ac-error">{row.lastError}</div>}

      {editing ? (
        <form className="ac-form" onSubmit={save}>
          <input placeholder="Portal username" required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
          <input type="password" placeholder="Portal password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && <div className="ac-error">{error}</div>}
          <div className="ac-actions">
            {row.saved && (
              <button type="button" className="ac-btn ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
            <button className="ac-btn" disabled={busy}>
              {busy ? "Saving…" : "Save login"}
            </button>
          </div>
        </form>
      ) : (
        <div className="ac-saved">
          <div className="ac-user">
            <span>Username</span>
            <b>{row.username}</b>
          </div>
          <div className="ac-actions">
            <button className="ac-btn ghost" onClick={remove} disabled={busy}>
              Remove
            </button>
            <button className="ac-btn" onClick={() => setEditing(true)}>
              Change
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AirlineConnectorSection() {
  const [rows, setRows] = useState<LoginRow[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await staffFetch("/api/staff/airline-logins");
    if (!res.ok) {
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't load your logins");
      return;
    }
    const body = (await res.json()) as { name: string; logins: LoginRow[] };
    setName(body.name);
    setRows(body.logins);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="ac-page">
      <div className="ac-intro">
        <h2>Airline Connector</h2>
        <p>
          Your own portal logins, saved under <b>{name || "your name"}</b>. When a booking comes in, the control room lists everyone with a login
          for that airline — pick a name and the bot books on hold with that login.
        </p>
      </div>
      {error && <div className="ac-error">{error}</div>}
      {!rows && !error && <div className="ac-loading">Loading…</div>}
      <div className="ac-grid">
        {rows?.map((row) => (
          <AirlineCard key={`${row.airline}-${row.saved}-${row.username}`} row={row} owner={name} onSaved={load} />
        ))}
      </div>
    </div>
  );
}
