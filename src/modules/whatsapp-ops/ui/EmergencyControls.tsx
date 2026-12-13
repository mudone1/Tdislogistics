"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, useOps } from "./OpsShell";
import { lagosDateTime, lagosTime, relative } from "./format";
import type { ControlStateView } from "./types";

// Labels duplicated from control.ts SCOPE_LABELS so this client bundle
// doesn't import server code.
const LABELS: Record<string, { label: string; description: string }> = {
  GLOBAL: { label: "All automated WhatsApp operations", description: "Every automated reply, follow-up and scheduled message." },
  FLIGHT_SEARCH: { label: "Flight search", description: "Fare searches and quotes requested over WhatsApp." },
  BOOKING: { label: "Booking automation", description: "Book-on-Hold requests and their PNR follow-ups. Results produced while paused are held and sent after resume." },
  OCR: { label: "Document & image reading", description: "Passport/ID and ticket extraction from images." },
  BALANCE: { label: "Balance updates", description: "Hourly balance broadcast (including its forced airline sync) and on-request balance updates." },
  DEPOSIT: { label: "Deposit tracking", description: "Payment screenshot checks and credited/not-credited tagging." },
  REPORTS: { label: "Automated reports", description: "Daily deposit report posted to the team groups." },
  HELP: { label: "Help Center", description: "/inst menu navigation." },
  GENERAL: { label: "General assistant replies", description: "Everything else the assistant answers." },
};

type Pending = { control: ControlStateView; action: "PAUSE" | "RESUME" };

export default function EmergencyControls() {
  const { status, statusError, me, api, refreshStatus } = useOps();
  const [pending, setPending] = useState<Pending | null>(null);
  const [lastChange, setLastChange] = useState<{ scope: string; version: number; at: string } | null>(null);
  const isAdmin = me.role === "ops_admin";

  if (!status) {
    return (
      <section>
        <h1>Emergency Controls</h1>
        {statusError ? <div className="card error-card">{statusError}</div> : <p className="muted">Loading…</p>}
      </section>
    );
  }

  const global = status.controls.find((c) => c.scope === "GLOBAL")!;
  const workflows = status.controls.filter((c) => c.scope !== "GLOBAL");
  const globalPaused = global.state !== "RUNNING";

  // Has the bot picked up the most recent change made from this page?
  const applied = status.bot.lastAppliedDetail;
  const confirmed =
    lastChange && applied && applied.scope === lastChange.scope && (applied.version ?? 0) >= lastChange.version ? status.bot.lastAppliedAt : null;

  return (
    <section className="stack-l">
      <div>
        <h1>Emergency Controls</h1>
        <p className="muted">
          Pausing is enforced by the bot&apos;s send gateway on the server, not by this page. While paused, incoming messages are kept (marked
          deferred) and nothing automated is sent. The WhatsApp connection, bookings, records and this dashboard keep running.
        </p>
      </div>

      {!isAdmin && <div className="card notice">You are signed in as a viewer. Only administrators can pause or resume.</div>}

      {lastChange && (
        <div className={`card ${confirmed ? "notice-ok" : "notice"}`} role="status">
          {confirmed
            ? `The bot applied the change at ${lagosTime(confirmed)} (Lagos). Messages already handed to WhatsApp before that moment could not be recalled.`
            : "Change saved. Waiting for the bot to apply it (normally within a few seconds)…"}
        </div>
      )}

      {/* Global */}
      <div className={`card global-card ${globalPaused ? "is-paused" : ""}`}>
        <div className="global-head">
          <div>
            <div className="eyebrow">Global</div>
            <h2>{globalPaused ? "All automated WhatsApp operations are PAUSED" : "All automated WhatsApp operations are running"}</h2>
            {globalPaused && (
              <p className="small">
                {global.state === "SUSPENDED_AUTO" ? "Suspended automatically" : "Paused"} {lagosDateTime(global.changedAt)} by {global.changedByEmail ?? global.changedBy}
                {global.reason ? ` — “${global.reason}”` : ""}
              </p>
            )}
          </div>
          {globalPaused ? (
            <button className="btn btn-ok btn-big" disabled={!isAdmin} onClick={() => setPending({ control: global, action: "RESUME" })}>
              Resume all automated operations
            </button>
          ) : (
            <button className="btn btn-danger btn-big" disabled={!isAdmin} onClick={() => setPending({ control: global, action: "PAUSE" })}>
              PAUSE ALL AUTOMATED WHATSAPP OPERATIONS
            </button>
          )}
        </div>
        <div className="kpis">
          <Kpi label="Received today" value={status.today.received} />
          <Kpi label="Sent today" value={status.today.sent} />
          <Kpi label="Deferred today" value={status.today.deferred} hint="kept while paused" />
          <Kpi label="Held for later delivery" value={status.outboxHeld} hint="booking results" />
        </div>
      </div>

      {/* What this number does */}
      <FeaturesCard isAdmin={isAdmin} />

      {/* Per workflow */}
      <div className="card">
        <h2>Individual workflows</h2>
        <p className="muted small">Pause one workflow without stopping the rest of the bot. A global pause overrides these.</p>
        <div className="workflow-list">
          {workflows.map((c) => {
            const paused = c.state !== "RUNNING";
            return (
              <div key={c.scope} className={`workflow-row ${paused ? "is-paused" : ""}`}>
                <div className="workflow-text">
                  <div className="row gap-s">
                    <strong>{LABELS[c.scope]?.label ?? c.scope}</strong>
                    <span className={`pill pill-${paused ? "danger" : globalPaused ? "warn" : "ok"}`}>
                      {paused ? (c.state === "SUSPENDED_AUTO" ? "Suspended" : "Paused") : globalPaused ? "Held by global pause" : "Running"}
                    </span>
                  </div>
                  <div className="muted small">{LABELS[c.scope]?.description}</div>
                  {paused && (
                    <div className="small">
                      Since {lagosDateTime(c.changedAt)} by {c.changedByEmail ?? c.changedBy}
                      {c.reason ? ` — “${c.reason}”` : ""}
                    </div>
                  )}
                </div>
                <button
                  className={`btn ${paused ? "btn-ok" : "btn-outline-danger"}`}
                  disabled={!isAdmin}
                  onClick={() => setPending({ control: c, action: paused ? "RESUME" : "PAUSE" })}
                >
                  {paused ? "Resume" : "Pause"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* History */}
      <div className="card">
        <h2>Pause &amp; resume history</h2>
        {status.recentActions.length === 0 ? (
          <p className="muted small">No pause or resume actions yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When (Lagos)</th>
                  <th>Action</th>
                  <th>Scope</th>
                  <th>By</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {status.recentActions.map((a, i) => (
                  <tr key={i}>
                    <td title={relative(a.at)}>{lagosDateTime(a.at)}</td>
                    <td>
                      <span className={`pill pill-${a.action === "CONTROL_PAUSE" ? "danger" : "ok"}`}>{a.action === "CONTROL_PAUSE" ? "Pause" : "Resume"}</span>
                    </td>
                    <td>{LABELS[a.target ?? ""]?.label ?? a.target}</td>
                    <td>{a.email ?? "—"}</td>
                    <td>{a.detail?.reason ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pending && (
        <ConfirmDialog
          pending={pending}
          onCancel={() => setPending(null)}
          onConfirm={async (reason) => {
            const res = await api<{ state: ControlStateView }>("/api/ops/whatsapp/control", {
              method: "POST",
              body: JSON.stringify({ channelId: status.channelId, scope: pending.control.scope, action: pending.action, reason, expectedVersion: pending.control.version }),
            });
            setLastChange({ scope: res.state.scope, version: res.state.version, at: res.state.changedAt });
            setPending(null);
            await refreshStatus();
          }}
        />
      )}
    </section>
  );
}

function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="kpi">
      <div className="kpi-value">{value.toLocaleString("en-NG")}</div>
      <div className="kpi-label">{label}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}

function ConfirmDialog({ pending, onCancel, onConfirm }: { pending: Pending; onCancel: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const isGlobal = pending.control.scope === "GLOBAL";
  const word = pending.action; // "PAUSE" | "RESUME"
  const label = LABELS[pending.control.scope]?.label ?? pending.control.scope;
  const needsTyping = isGlobal;
  const canSubmit = reason.trim().length >= 5 && (!needsTyping || typed.trim().toUpperCase() === word) && !busy;

  useEffect(() => {
    reasonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => !busy && onCancel()}>
      <form className="modal card" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2 id="confirm-title">
          {word === "PAUSE" ? "Pause" : "Resume"} {isGlobal ? "ALL automated WhatsApp operations" : label}?
        </h2>
        {word === "PAUSE" ? (
          <ul className="small">
            {isGlobal ? (
              <>
                <li>No automated message will be sent — replies, follow-ups, scheduled reports.</li>
                <li>Incoming messages are kept and marked deferred; the assistant isn&apos;t called, so no searches or bookings start.</li>
                <li>Booking results that arrive meanwhile are held and delivered gradually after resume.</li>
                <li>The WhatsApp session stays connected and logged in.</li>
              </>
            ) : (
              <>
                <li>{label} stops: new requests for it are deferred, and its automated messages are not sent.</li>
                <li>The rest of the bot keeps running.</li>
              </>
            )}
          </ul>
        ) : (
          <ul className="small">
            <li>Automation for {isGlobal ? "all workflows (except any paused individually)" : label} restarts within a few seconds.</li>
            <li>Held booking results are sent gradually (at most one every 10 seconds); expired ones are discarded.</li>
            <li>Messages deferred while paused are not answered automatically — staff should review them.</li>
            <li>This confirms TDIS&apos;s own systems are ready. It says nothing about the number&apos;s standing with WhatsApp.</li>
          </ul>
        )}
        <label className="field">
          <span>Reason (recorded in the audit log)</span>
          <textarea ref={reasonRef} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={word === "PAUSE" ? "e.g. Duplicate replies seen in the sales group" : "e.g. Duplicate-reply bug fixed and redeployed"} />
        </label>
        {needsTyping && (
          <label className="field">
            <span>
              Type <strong>{word}</strong> to confirm
            </span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="row gap-s end">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className={`btn ${word === "PAUSE" ? "btn-danger" : "btn-ok"}`} disabled={!canSubmit}>
            {busy ? "Saving…" : word === "PAUSE" ? "Pause" : "Resume"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Which jobs this WhatsApp number does. Unlike a pause, this is the number's
// normal setup: e.g. the main number does quotes only and the second number
// does the booking desk.
function FeaturesCard({ isAdmin }: { isAdmin: boolean }) {
  const { status, api, refreshStatus } = useOps();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!status) return null;
  const name = status.channels.find((c) => c.id === status.channelId)?.label ?? status.channelId;
  return (
    <div className="card">
      <h2>What this number does — {name}</h2>
      <p className="muted small">
        Turn a job on or off for this number. The bot applies it within a few seconds. &quot;Server default&quot; means it follows the
        bot&apos;s own setup until you choose here.
      </p>
      {error && <div className="error-text small">{error}</div>}
      <div className="workflow-list">
        {status.features.map((f) => {
          const on = f.state === "ON";
          const off = f.state === "OFF";
          return (
            <div key={f.key} className={`workflow-row ${off ? "is-paused" : ""}`}>
              <div className="workflow-text">
                <div className="row gap-s">
                  <strong>{f.label}</strong>
                  <span className={`pill pill-${on ? "ok" : off ? "danger" : "neutral"}`}>{on ? "On" : off ? "Off" : "Server default"}</span>
                </div>
                <div className="muted small">{f.description}</div>
                {f.changedAt && (
                  <div className="small">
                    Set {lagosDateTime(f.changedAt)} by {f.changedByEmail ?? "an admin"}
                  </div>
                )}
              </div>
              <div className="row gap-s">
                <button
                  className={`btn btn-small ${on ? "btn-ok" : "btn-ghost"}`}
                  disabled={!isAdmin || busy !== null || on}
                  onClick={() => void change(f.key, true)}
                >
                  On
                </button>
                <button
                  className={`btn btn-small ${off ? "btn-danger" : "btn-ghost"}`}
                  disabled={!isAdmin || busy !== null || off}
                  onClick={() => void change(f.key, false)}
                >
                  Off
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  async function change(key: string, on: boolean) {
    setBusy(key);
    setError(null);
    try {
      await api("/api/ops/whatsapp/features", { method: "POST", body: JSON.stringify({ channelId: status!.channelId, key, on }) });
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }
}
