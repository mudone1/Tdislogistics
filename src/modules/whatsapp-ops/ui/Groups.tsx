"use client";

import { useState } from "react";
import { BarList, ChartCard, Stat } from "./charts";
import { FilterBar, useAnalytics, useFilters } from "./Filters";
import { lagosShort } from "./labels";

interface Group {
  id: string | null;
  title: string;
  messages: number;
  responses: number;
  answered: number;
  ignored: number;
  failedSends: number;
  participants: number;
  bookingsRequested: number;
  bookingsSucceeded: number;
  lastActive: string;
  today: number;
  avgDaily: number;
  unusual: boolean;
  engagementPct: number | null;
}

interface GroupsData {
  total: number;
  totals: { messages: number; responses: number; ignored: number };
  unusualToday: number;
  groups: Group[];
}

const SORTS = [
  { value: "messages", label: "Messages" },
  { value: "responses", label: "Bot responses" },
  { value: "participants", label: "Active members" },
  { value: "ignored", label: "Ignored messages" },
  { value: "lastActive", label: "Last activity" },
];

export default function Groups() {
  const [filters, setFilters, q] = useFilters();
  const [sort, setSort] = useState("messages");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const { data, error, loading } = useAnalytics<GroupsData>(
    "/api/ops/whatsapp/analytics/groups",
    `${q}&sort=${sort}&order=${order}`,
  );

  return (
    <section className="stack-l">
      <div>
        <h1>Group Analytics</h1>
        <p className="muted">
          WhatsApp groups the bot is in. In groups the bot only acts when
          mentioned (@tdisbot), so most group chatter shows as ignored.
          That&apos;s expected.
        </p>
      </div>
      <FilterBar
        filters={filters}
        onChange={setFilters}
        showKind={false}
        exportType="groups"
      />
      {error && <div className="card error-card">{error}</div>}
      {data && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          <div className="kpis">
            <Stat label="Active groups" value={data.total} />
            <Stat label="Group messages" value={data.totals.messages} />
            <Stat
              label="Bot responses in groups"
              value={data.totals.responses}
            />
            <Stat
              label="Unusually active today"
              value={data.unusualToday}
              tone={data.unusualToday ? "warn" : undefined}
              hint="20+ messages and over 3× the group's 14-day average"
            />
          </div>

          <ChartCard
            title="Most active groups"
            subtitle="Incoming messages in the period (top 10)"
          >
            <BarList
              items={data.groups
                .slice(0, 10)
                .map((g) => ({
                  label: g.title,
                  value: g.messages,
                  tip: `${g.title}: ${g.messages} messages, ${g.responses} bot replies`,
                }))}
              empty="No group messages in this period."
            />
          </ChartCard>

          <div className="card">
            <div className="chart-head">
              <h2>All groups</h2>
              <div className="row gap-s">
                <label className="filter">
                  <span>Sort by</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                  >
                    {SORTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="segmented" role="group" aria-label="Order">
                  <button
                    className={order === "desc" ? "active" : ""}
                    onClick={() => setOrder("desc")}
                  >
                    Most
                  </button>
                  <button
                    className={order === "asc" ? "active" : ""}
                    onClick={() => setOrder("asc")}
                  >
                    Least
                  </button>
                </div>
              </div>
            </div>
            {data.groups.length === 0 ? (
              <p className="muted">No group activity in this period.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Group</th>
                      <th className="num">Messages</th>
                      <th className="num">Bot responses</th>
                      <th className="num">Ignored</th>
                      <th className="num">Active members</th>
                      <th className="num">Bookings</th>
                      <th className="num">Today</th>
                      <th>Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.groups.map((g, i) => (
                      <tr key={g.id ?? i}>
                        <td className="muted">{i + 1}</td>
                        <td>
                          <div className="strong">{g.title}</div>
                          {g.unusual && (
                            <span className="pill pill-warn">
                              ⚠ Unusually active today
                            </span>
                          )}
                        </td>
                        <td className="num">{g.messages}</td>
                        <td className="num">{g.responses}</td>
                        <td className="num">{g.ignored}</td>
                        <td className="num">{g.participants}</td>
                        <td className="num">
                          {g.bookingsRequested
                            ? `${g.bookingsSucceeded}/${g.bookingsRequested}`
                            : "—"}
                        </td>
                        <td
                          className="num"
                          title={`14-day average: ${g.avgDaily}/day`}
                        >
                          {g.today}
                        </td>
                        <td>{lagosShort(g.lastActive)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">
              Group names update when the bot next sees a message in the group.
              &quot;Unnamed group&quot; means it hasn&apos;t yet. Bookings =
              PNRs created / booking requests.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
