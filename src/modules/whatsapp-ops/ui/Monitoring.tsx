"use client";

import { BarList, ChartCard, Stat } from "./charts";
import { FilterBar, useAnalytics, useFilters } from "./Filters";
import { WORKFLOW_LABELS, lagosShort } from "./labels";
import { relative } from "./format";

interface MonitoringData {
  process: {
    lastHeartbeatAt: string | null;
    heartbeatAgeSec: number | null;
    alive: boolean;
    connectionState: string | null;
    processStartedAt: string | null;
    numberMasked: string | null;
  };
  uptime: { openMs: number; totalMs: number; pct: number | null };
  counts: {
    disconnects: number;
    reconnects: number;
    qrScansRequested: number;
    restarts: number;
    duplicatesPrevented: number;
    warnings: number;
    errors: number;
  };
  disconnectReasons: { reason: string; count: number }[];
  delivery: {
    attempted: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    successPct: number | null;
  };
  recentFailures: {
    occurredAt: string;
    workflow: string | null;
    conversationKind: string;
    errorDetail: string | null;
  }[];
  timeline: {
    at: string;
    type: string;
    severity: string;
    note: string | null;
  }[];
}

const EVENT_LABELS: Record<string, string> = {
  CONNECTION_OPEN: "Connected to WhatsApp",
  CONNECTION_CLOSE: "Disconnected",
  QR_ISSUED: "QR code issued (waiting for scan)",
  SERVICE_STARTED: "Bot process started",
};

const hours = (ms: number) => {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

export default function Monitoring() {
  const [filters, setFilters, q] = useFilters();
  const { data, error, loading } = useAnalytics<MonitoringData>(
    "/api/ops/whatsapp/monitoring",
    q,
  );
  const p = data?.process;
  const processTone = !p
    ? "neutral"
    : !p.lastHeartbeatAt
      ? "neutral"
      : p.alive
        ? "ok"
        : "danger";

  return (
    <section className="stack-l">
      <div>
        <h1>WhatsApp Monitoring</h1>
        <p className="muted">
          Health of the bot process and its WhatsApp connection, and whether its
          messages are getting through.
        </p>
      </div>
      <FilterBar filters={filters} onChange={setFilters} showKind={false} />
      {error && <div className="card error-card">{error}</div>}
      {data && p && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          <div className="card">
            <div className="row gap-s">
              <span className={`pill pill-${processTone}`}>
                {!p.lastHeartbeatAt
                  ? "● No heartbeat yet"
                  : p.alive
                    ? "● Bot process running"
                    : "● Bot process not responding"}
              </span>
              {p.connectionState && (
                <span
                  className={`pill pill-${p.connectionState === "OPEN" ? "ok" : p.connectionState === "CLOSED" ? "danger" : "warn"}`}
                >
                  WhatsApp:{" "}
                  {p.connectionState === "OPEN"
                    ? "connected"
                    : p.connectionState === "CLOSED"
                      ? "disconnected"
                      : "connecting"}
                </span>
              )}
            </div>
            <p className="muted small">
              {p.lastHeartbeatAt
                ? `Last heartbeat ${relative(p.lastHeartbeatAt)} (${lagosShort(p.lastHeartbeatAt)}). Process started ${lagosShort(p.processStartedAt)}.`
                : "The bot sends a heartbeat every minute once it runs the updated code. None has arrived yet, so the bot is either still on the old version or not connected to the database."}
            </p>
          </div>

          <div className="kpis">
            <Stat
              label="Connection uptime"
              value={data.uptime.pct}
              suffix="%"
              hint={
                data.uptime.pct == null
                  ? "no connection events in this period"
                  : `connected ${hours(data.uptime.openMs)} of ${hours(data.uptime.totalMs)}`
              }
            />
            <Stat
              label="Disconnections"
              value={data.counts.disconnects}
              tone={data.counts.disconnects ? "warn" : undefined}
            />
            <Stat
              label="Delivery success"
              value={data.delivery.successPct}
              suffix="%"
              hint={`${data.delivery.sent} sent · ${data.delivery.failed} failed`}
              tone={data.delivery.failed ? "warn" : undefined}
            />
            <Stat
              label="Duplicates prevented"
              value={data.counts.duplicatesPrevented}
              hint="the same incoming message delivered twice, answered once"
            />
          </div>
          <div className="kpis">
            <Stat label="Reconnections" value={data.counts.reconnects} />
            <Stat
              label="QR scans requested"
              value={data.counts.qrScansRequested}
              tone={data.counts.qrScansRequested ? "warn" : undefined}
              hint="the WhatsApp session needed re-linking"
            />
            <Stat label="Process restarts" value={data.counts.restarts} />
            <Stat
              label="Errors logged"
              value={data.counts.errors}
              tone={data.counts.errors ? "danger" : undefined}
              hint={`${data.counts.warnings} warnings`}
            />
          </div>

          <div className="grid-2">
            <ChartCard
              title="Why the connection dropped"
              subtitle="Disconnections in the period, by reason"
            >
              <BarList
                items={data.disconnectReasons.map((r) => ({
                  label: r.reason,
                  value: r.count,
                }))}
                empty="No disconnections in this period."
              />
            </ChartCard>
            <div className="card">
              <h2>Delivery receipts</h2>
              <table className="table">
                <tbody>
                  <tr>
                    <td>Send attempts</td>
                    <td className="num">{data.delivery.attempted}</td>
                  </tr>
                  <tr>
                    <td>Sent</td>
                    <td className="num">{data.delivery.sent}</td>
                  </tr>
                  <tr>
                    <td>Delivered to phone</td>
                    <td className="num">{data.delivery.delivered}</td>
                  </tr>
                  <tr>
                    <td>Read</td>
                    <td className="num">{data.delivery.read}</td>
                  </tr>
                  <tr>
                    <td>Failed</td>
                    <td className="num">{data.delivery.failed}</td>
                  </tr>
                </tbody>
              </table>
              <p className="muted small">
                Delivered and read depend on WhatsApp sending receipts; groups
                and people with read receipts off report fewer.
              </p>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h2>Connection timeline</h2>
              {data.timeline.length === 0 ? (
                <p className="muted small">
                  No connection events in this period.
                </p>
              ) : (
                <ul className="timeline">
                  {data.timeline.map((e, i) => (
                    <li key={i} className={`tl-${e.severity.toLowerCase()}`}>
                      <span className="tl-time">{lagosShort(e.at)}</span>
                      <span>
                        {EVENT_LABELS[e.type] ?? e.type}
                        {e.note ? ` (${e.note})` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card">
              <h2>Recent failed sends</h2>
              {data.recentFailures.length === 0 ? (
                <p className="muted small">No failed sends in this period.</p>
              ) : (
                <table className="table">
                  <tbody>
                    {data.recentFailures.map((f, i) => (
                      <tr key={i}>
                        <td>{lagosShort(f.occurredAt)}</td>
                        <td>
                          {WORKFLOW_LABELS[f.workflow ?? "UNATTRIBUTED"] ??
                            f.workflow}
                        </td>
                        <td className="muted small">
                          {f.conversationKind === "GROUP"
                            ? "Group"
                            : "Personal"}
                        </td>
                        <td className="muted small">
                          {f.errorDetail?.slice(0, 80) ?? ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
