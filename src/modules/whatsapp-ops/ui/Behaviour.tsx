"use client";

import type { BehaviourView } from "../risk/server";
import { ChartCard, LineChart, Stat } from "./charts";
import { useAnalytics } from "./Filters";
import { bucketLabel, bucketTip, lagosShort } from "./labels";
import { useOps } from "./OpsShell";

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
const UNUSUAL: Record<string, { label: string; tone: string }> = {
  MORE_SENT: { label: "Sent far more than usual", tone: "warn" },
  MORE_RECEIVED: { label: "Received far more than usual", tone: "neutral" },
  SILENT: { label: "Nothing came in", tone: "danger" },
};

export default function Behaviour() {
  const { channel } = useOps();
  const { data, error, loading } = useAnalytics<BehaviourView>("/api/ops/whatsapp/behaviour", `channel=${encodeURIComponent(channel)}`);

  return (
    <section className="stack-l">
      <div>
        <h1>Behaviour Analysis</h1>
        <p className="muted">
          What is normal for this number at each hour of the day, learned from its last 28 days, and when it did something different.
        </p>
      </div>
      {error && <div className="card error-card">{error}</div>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          {data.learning && (
            <div className="card notice">
              Still learning: {Math.floor(data.days)} of 14 days recorded. Until then the warnings use safe fixed limits, and the numbers below may
              still move.
            </div>
          )}
          <div className="kpis">
            <Stat label="Received today" value={data.today.in} hint={`average by now: ${data.today.usualIn}`} />
            <Stat label="Sent today" value={data.today.out} hint={`average by now: ${data.today.usualOut}`} />
            <Stat label="Sent this hour" value={data.thisHour.out} hint={`usual highest: ${Math.round(data.usualMaxNow)}`} />
            <Stat label="Unusual hours" value={data.unusual.length} hint="in the last 7 days" />
          </div>
          <div className="grid-2">
            <ChartCard title="Messages received" subtitle="Last 24 hours against the average for each hour">
              <LineChart
                points={data.hours.map((h) => ({ t: h.t, now: h.in, usual: h.usualIn }))}
                series={[
                  { key: "now", label: "Received", color: "var(--series-1)" },
                  { key: "usual", label: "Average", color: "var(--series-2)" },
                ]}
                tickLabel={(t) => bucketLabel(t, "hour")}
                tipLabel={(t) => bucketTip(t, "hour")}
              />
            </ChartCard>
            <ChartCard title="Messages sent" subtitle="Last 24 hours against the average for each hour">
              <LineChart
                points={data.hours.map((h) => ({ t: h.t, now: h.out, usual: h.usualOut }))}
                series={[
                  { key: "now", label: "Sent", color: "var(--series-1)" },
                  { key: "usual", label: "Average", color: "var(--series-2)" },
                ]}
                tickLabel={(t) => bucketLabel(t, "hour")}
                tipLabel={(t) => bucketTip(t, "hour")}
              />
            </ChartCard>
          </div>
          <div className="card">
            <h2>Unusual hours</h2>
            {data.unusual.length === 0 ? (
              <p className="muted small">Nothing unusual in the last 7 days.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Hour (Lagos)</th>
                      <th>What happened</th>
                      <th className="num">Messages</th>
                      <th className="num">Usual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.unusual.map((u, i) => (
                      <tr key={i}>
                        <td>{lagosShort(u.t)}</td>
                        <td>
                          <span className={`pill pill-${UNUSUAL[u.kind].tone}`}>{UNUSUAL[u.kind].label}</span>
                        </td>
                        <td className="num">{u.count}</td>
                        <td className="num">
                          {u.kind === "SILENT" ? "about" : "up to"} {Math.round(u.usual)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="card">
            <h2>What is normal, hour by hour</h2>
            <p className="muted small">&quot;Busy&quot; is the level only 1 hour in 20 goes above, counting the hour before and after.</p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Hour (Lagos)</th>
                    <th className="num">Received, average</th>
                    <th className="num">Received, busy</th>
                    <th className="num">Sent, average</th>
                    <th className="num">Sent, busy</th>
                  </tr>
                </thead>
                <tbody>
                  {data.normal.map((n) => (
                    <tr key={n.hour}>
                      <td>{hh(n.hour)}</td>
                      <td className="num">{Math.round(n.inAverage)}</td>
                      <td className="num">{Math.round(n.inP95)}</td>
                      <td className="num">{Math.round(n.outAverage)}</td>
                      <td className="num">{Math.round(n.outP95)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
