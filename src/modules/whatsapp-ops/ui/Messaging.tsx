"use client";

import {
  BarList,
  ChartCard,
  ColumnChart,
  Heatmap,
  LineChart,
  Stat,
} from "./charts";
import { FilterBar, useAnalytics, useFilters } from "./Filters";
import { WORKFLOW_LABELS, bucketLabel, bucketTip } from "./labels";

interface Summary {
  received: number;
  sent: number;
  delivered: number;
  read: number;
  failedSends: number;
  answered: number;
  unanswered: number;
  ignored: number;
  deferred: number;
  processingFailed: number;
  personalReceived: number;
  groupReceived: number;
  personalResponses: number;
  groupResponses: number;
  imagesReceived: number;
  documentsReceived: number;
}

interface MessagingData {
  range: { label: string; bucket: "hour" | "day" | "month" };
  summary: Summary;
  change: {
    received: number | null;
    sent: number | null;
    answered: number | null;
    customers: number | null;
    bookings: number | null;
  };
  uniques: { customers: number; personalChats: number; groups: number };
  responseTime: {
    medianSec: number | null;
    p90Sec: number | null;
    replies: number;
  };
  bookings: {
    requested: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    inProgress: number;
  };
  busiest: {
    day: string | null;
    dayCount: number;
    hour: number | null;
    hourCount: number;
  };
  byHour: number[];
  heat: { dow: number; hour: number; n: number }[];
  byWorkflow: { workflow: string; n: number }[];
  series: { t: string; received: number; sent: number; failed: number }[];
}

const secs = (s: number | null) =>
  s == null
    ? null
    : s < 60
      ? `${s}s`
      : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
const pct = (a: number, b: number) =>
  b ? `${Math.round((a / b) * 1000) / 10}%` : "—";

export default function Messaging() {
  const [filters, setFilters, q] = useFilters();
  const { data, error, loading } = useAnalytics<MessagingData>(
    "/api/ops/whatsapp/analytics/messaging",
    q,
  );
  const s = data?.summary;
  const hh = (h: number) => String(h).padStart(2, "0");

  return (
    <section className="stack-l">
      <div>
        <h1>Messaging Analytics</h1>
        <p className="muted">
          Every count is a real recorded message. Each message is counted once,
          even if WhatsApp delivers it twice.
        </p>
      </div>
      <FilterBar
        filters={filters}
        onChange={setFilters}
        exportType="messaging"
        rangeLabel={data?.range.label}
      />
      {error && <div className="card error-card">{error}</div>}
      {!data && !error && <p className="muted">{loading ? "Loading…" : ""}</p>}
      {data && s && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          <div className="kpis">
            <Stat
              label="Messages received"
              value={s.received}
              change={data.change.received}
              upIsGood
            />
            <Stat
              label="Bot messages sent"
              value={s.sent}
              change={data.change.sent}
              upIsGood
            />
            <Stat
              label="Messages answered"
              value={s.answered}
              change={data.change.answered}
              hint={
                s.answered + s.unanswered
                  ? `${pct(s.answered, s.answered + s.unanswered)} of messages that needed a reply`
                  : "nothing needed a reply yet"
              }
            />
            <Stat
              label="Unique customers"
              value={data.uniques.customers}
              change={data.change.customers}
              hint={`${data.uniques.personalChats} direct chats · ${data.uniques.groups} groups`}
            />
          </div>
          <div className="kpis">
            <Stat
              label="Unanswered"
              value={s.unanswered}
              tone={s.unanswered ? "warn" : undefined}
              hint="needed a reply but got none"
              upIsGood={false}
            />
            <Stat
              label="Ignored / filtered"
              value={s.ignored}
              hint="e.g. group chatter without @tdisbot"
            />
            <Stat
              label="Failed deliveries"
              value={s.failedSends}
              tone={s.failedSends ? "danger" : undefined}
            />
            <Stat
              label="Median reply time"
              value={secs(data.responseTime.medianSec)}
              hint={
                data.responseTime.p90Sec != null
                  ? `90% within ${secs(data.responseTime.p90Sec)}`
                  : "no replies yet"
              }
            />
          </div>

          <ChartCard
            title={`Messages per ${data.range.bucket}`}
            subtitle="Incoming messages and the bot's sent replies"
            table={
              <table className="table">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th className="num">Received</th>
                    <th className="num">Sent</th>
                    <th className="num">Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.series.map((p) => (
                    <tr key={p.t}>
                      <td>{bucketTip(p.t, data.range.bucket)}</td>
                      <td className="num">{p.received}</td>
                      <td className="num">{p.sent}</td>
                      <td className="num">{p.failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          >
            <LineChart
              points={data.series}
              series={[
                {
                  key: "received",
                  label: "Received",
                  color: "var(--series-1)",
                },
                {
                  key: "sent",
                  label: "Sent by the bot",
                  color: "var(--series-2)",
                },
              ]}
              tickLabel={(t) => bucketLabel(t, data.range.bucket)}
              tipLabel={(t) => bucketTip(t, data.range.bucket)}
            />
          </ChartCard>

          <div className="grid-2">
            <ChartCard
              title="Incoming messages by hour"
              subtitle={
                data.busiest.hour != null
                  ? `Busiest hour: ${hh(data.busiest.hour)}:00–${hh(data.busiest.hour)}:59 (${data.busiest.hourCount.toLocaleString("en-NG")})`
                  : "No messages in this period"
              }
              table={
                <table className="table">
                  <tbody>
                    {data.byHour.map((v, h) => (
                      <tr key={h}>
                        <td>
                          {hh(h)}:00–{hh(h)}:59
                        </td>
                        <td className="num">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            >
              <ColumnChart
                data={data.byHour.map((v, h) => ({
                  label: hh(h),
                  tip: `${hh(h)}:00–${hh(h)}:59`,
                  value: v,
                }))}
                valueLabel="Messages"
              />
            </ChartCard>
            <ChartCard
              title="Bot replies by workflow"
              subtitle="Sent messages, by what the bot was doing"
            >
              <BarList
                items={data.byWorkflow.map((w) => ({
                  label: WORKFLOW_LABELS[w.workflow] ?? w.workflow,
                  value: w.n,
                }))}
              />
            </ChartCard>
          </div>

          <ChartCard
            title="When customers message"
            subtitle={
              data.busiest.day
                ? `Busiest day: ${data.busiest.day} (${data.busiest.dayCount.toLocaleString("en-NG")} messages)`
                : "Incoming messages by day and hour"
            }
          >
            <Heatmap cells={data.heat} />
          </ChartCard>

          <div className="grid-2">
            <div className="card">
              <h2>Personal vs group</h2>
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    <th className="num">Received</th>
                    <th className="num">Bot replies</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Personal chats</td>
                    <td className="num">{s.personalReceived}</td>
                    <td className="num">{s.personalResponses}</td>
                  </tr>
                  <tr>
                    <td>Groups</td>
                    <td className="num">{s.groupReceived}</td>
                    <td className="num">{s.groupResponses}</td>
                  </tr>
                </tbody>
              </table>
              <p className="muted small">
                Images received: {s.imagesReceived} · Documents received:{" "}
                {s.documentsReceived} · Deferred while paused: {s.deferred}
              </p>
            </div>
            <div className="card">
              <h2>Bookings from WhatsApp</h2>
              <table className="table">
                <tbody>
                  <tr>
                    <td>Booking requests</td>
                    <td className="num">{data.bookings.requested}</td>
                  </tr>
                  <tr>
                    <td>PNR created</td>
                    <td className="num">{data.bookings.succeeded}</td>
                  </tr>
                  <tr>
                    <td>Failed</td>
                    <td className="num">{data.bookings.failed}</td>
                  </tr>
                  <tr>
                    <td>Cancelled</td>
                    <td className="num">{data.bookings.cancelled}</td>
                  </tr>
                  <tr>
                    <td>Still running</td>
                    <td className="num">{data.bookings.inProgress}</td>
                  </tr>
                </tbody>
              </table>
              <p className="muted small">
                From the booking automation records for WhatsApp chats.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
