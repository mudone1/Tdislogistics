"use client";

import { useEffect, useState } from "react";
import type { AlertView, RiskView } from "../risk/server";
import { useAnalytics } from "./Filters";
import { WORKFLOW_LABELS, lagosShort } from "./labels";
import { useOps } from "./OpsShell";

const TONE: Record<string, string> = { LOW: "neutral", MEDIUM: "warn", HIGH: "danger", CRITICAL: "danger" };
const word = (s: string) => `${s.charAt(0)}${s.slice(1).toLowerCase()}`;
const scopeName = (s: string) => (s === "GLOBAL" ? "everything" : (WORKFLOW_LABELS[s] ?? s));

export default function Risk() {
  const { channel, me, api, refreshStatus } = useOps();
  const q = `channel=${encodeURIComponent(channel)}`;
  const { data, error, reload } = useAnalytics<RiskView>("/api/ops/whatsapp/risk", q);
  const [closing, setClosing] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const isAdmin = me.role === "ops_admin";

  useEffect(() => {
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function post(path: string, body: unknown) {
    setBusy(true);
    setFailed(null);
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      setClosing(null);
      setNote("");
      reload();
      await refreshStatus();
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack-l">
      <div>
        <h1>Risk &amp; Alerts</h1>
        <p className="muted">
          The bot checks itself every minute for things that could get the number restricted, or leave customers without an answer.
        </p>
      </div>
      {error && <div className="card error-card">{error}</div>}
      {failed && <div className="card error-card" role="alert">{failed}</div>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <div className="stack-l">
          {data.open === null ? (
            <div className="card notice">Alerts aren&apos;t being kept yet: their database table hasn&apos;t been created. The checks below are live.</div>
          ) : data.open.length === 0 ? (
            <div className="card notice-ok">No open alerts.</div>
          ) : (
            data.open.map((a) => (
              <OpenAlert key={a.id} a={a}>
                {isAdmin && (
                  <div className="stack">
                    {closing === a.id ? (
                      <>
                        <label className="field">
                          <span>What was done about it?</span>
                          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Checked the chat, it was a test" />
                        </label>
                        <div className="row gap-s">
                          <button className="btn btn-small btn-ok" disabled={busy || note.trim().length < 5} onClick={() => void post(`/api/ops/whatsapp/risk/alerts/${a.id}`, { action: "RESOLVE", note })}>
                            Close alert
                          </button>
                          <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => setClosing(null)}>
                            Cancel
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="row gap-s">
                        {a.status === "OPEN" && (
                          <button className="btn btn-small" disabled={busy} onClick={() => void post(`/api/ops/whatsapp/risk/alerts/${a.id}`, { action: "ACKNOWLEDGE" })}>
                            I&apos;ve seen it
                          </button>
                        )}
                        <button
                          className="btn btn-small"
                          disabled={busy}
                          onClick={() => {
                            setNote("");
                            setClosing(a.id);
                          }}
                        >
                          Close…
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </OpenAlert>
            ))
          )}

          <div className="card">
            <h2>Automatic protection</h2>
            <div className="workflow-row">
              <div className="workflow-text">
                <div>
                  <span className={`pill pill-${data.autoProtect.on ? "ok" : "neutral"}`}>{data.autoProtect.on ? "On" : "Off"}</span>
                </div>
                <div className="muted small">
                  When on, the bot pauses itself if it keeps repeating a message, sends far more than normal, or writes to someone who said STOP. It
                  pauses only that job where it can, and only a person can start it again, in Emergency Controls.
                </div>
                {data.autoProtect.changedAt && (
                  <div className="small">
                    Turned {data.autoProtect.on ? "on" : "off"} {lagosShort(data.autoProtect.changedAt)} by {data.autoProtect.changedByEmail ?? "an admin"}
                  </div>
                )}
              </div>
              <button
                className={`btn ${data.autoProtect.on ? "" : "btn-primary"}`}
                disabled={!isAdmin || busy || data.open === null}
                onClick={() => void post(`/api/ops/whatsapp/risk/protection?${q}`, { on: !data.autoProtect.on })}
              >
                Turn {data.autoProtect.on ? "off" : "on"}
              </button>
            </div>
          </div>

          <div className="card">
            <h2>Checks right now</h2>
            {data.learningDays !== null && (
              <p className="muted small">Learning what is normal: {data.learningDays} of 14 days. A safe fixed limit is used until then.</p>
            )}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Now</th>
                    <th>Level</th>
                  </tr>
                </thead>
                <tbody>
                  {data.indicators.map((i) => (
                    <tr key={i.key}>
                      <td>
                        <strong>{i.label}</strong>
                        <div className="muted small">{i.checks}</div>
                      </td>
                      <td>{i.value}</td>
                      <td>
                        <span className={`pill pill-${i.severity ? TONE[i.severity] : "ok"}`}>{i.severity ? word(i.severity) : "Normal"}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">These are TDIS&apos;s own checks. WhatsApp doesn&apos;t publish its rules, so nothing here can promise how it treats the number.</p>
          </div>

          {data.open !== null && (
            <div className="card">
              <h2>Closed alerts, last 30 days</h2>
              {data.recent.length === 0 ? (
                <p className="muted small">None yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Started (Lagos)</th>
                        <th>Alert</th>
                        <th>Level</th>
                        <th>Closed</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent.map((a) => (
                        <tr key={a.id}>
                          <td>{lagosShort(a.openedAt)}</td>
                          <td>
                            {a.label}
                            <div className="muted small">{a.observed.join(" ")}</div>
                          </td>
                          <td>
                            <span className={`pill pill-${TONE[a.severity]}`}>{word(a.severity)}</span>
                          </td>
                          <td>
                            {lagosShort(a.resolvedAt)}
                            {a.resolvedByEmail && <div className="muted small">{a.resolvedByEmail}</div>}
                          </td>
                          <td>{a.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function OpenAlert({ a, children }: { a: AlertView; children: React.ReactNode }) {
  return (
    <div className="card stack">
      <div className="row gap-s">
        <span className={`pill pill-${TONE[a.severity]}`}>{word(a.severity)}</span>
        <h2>{a.label}</h2>
        {a.workflow && <span className="muted small">{scopeName(a.workflow)}</span>}
      </div>
      <div>
        <div className="eyebrow">What we counted</div>
        {a.observed.map((o) => (
          <div key={o}>{o}</div>
        ))}
      </div>
      {a.inferred && (
        <div>
          <div className="eyebrow">What it may mean</div>
          <div>{a.inferred}</div>
        </div>
      )}
      {a.action && (
        <div>
          <div className="eyebrow">What to do</div>
          <div>{a.action}</div>
        </div>
      )}
      <div className="muted small">
        Started {lagosShort(a.openedAt)}, last seen {lagosShort(a.lastSeenAt)}.
        {a.status === "ACKNOWLEDGED" && ` Seen by ${a.acknowledgedByEmail ?? "an admin"}.`}
        {a.suspendedScope && ` Automatic protection paused ${scopeName(a.suspendedScope)}.`}
      </div>
      {children}
    </div>
  );
}
