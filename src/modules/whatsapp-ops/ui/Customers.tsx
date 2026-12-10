"use client";

import { useState } from "react";
import { useOps } from "./OpsShell";
import { BarList, ColumnChart, Stat } from "./charts";
import { FilterBar, useAnalytics, useFilters } from "./Filters";
import { WORKFLOW_LABELS, bucketLabel, bucketTip, lagosShort } from "./labels";

interface Customer {
  participantId: string | null;
  displayName: string | null;
  phoneMasked: string | null;
  messages: number;
  responses: number;
  chats: number;
  activeDays: number;
  personalMessages: number;
  groupMessages: number;
  lastInRange: string;
  firstSeenAt: string | null;
  flightSearchResponses: number;
  documentResponses: number;
  bookingsRequested: number;
  bookingsSucceeded: number;
}

interface CustomersData {
  total: number;
  customers: Customer[];
  insights: {
    total: number;
    newCustomers: number;
    returningCustomers: number;
    frequentNoBooking: Customer[];
    frequentQuotes: Customer[];
    frequentDocuments: Customer[];
  };
}

interface Detail {
  participantId: string;
  displayName: string | null;
  phoneMasked: string | null;
  canReveal: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  daily: { t: string; n: number }[];
  byWorkflow: { workflow: string; n: number }[];
  chats: { kind: string; title: string; messages: number }[];
}

const SORTS = [
  { value: "messages", label: "Messages" },
  { value: "responses", label: "Bot responses" },
  { value: "activeDays", label: "Active days" },
  { value: "bookings", label: "Bookings" },
  { value: "lastSeen", label: "Last message" },
];

const who = (c: { displayName: string | null; phoneMasked: string | null }) =>
  c.displayName || c.phoneMasked || "Unknown";

export default function Customers() {
  const [filters, setFilters, q] = useFilters();
  const [sort, setSort] = useState("messages");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, loading } = useAnalytics<CustomersData>(
    "/api/ops/whatsapp/analytics/customers",
    `${q}&sort=${sort}&order=${order}`,
  );

  return (
    <section className="stack-l">
      <div>
        <h1>Customer Rankings</h1>
        <p className="muted">
          People who messaged the bot, ranked by activity. Phone numbers are
          masked. Lots of messages isn&apos;t the same as business value, so
          bookings are shown alongside.
        </p>
      </div>
      <FilterBar
        filters={filters}
        onChange={setFilters}
        exportType="customers"
      />
      {error && <div className="card error-card">{error}</div>}
      {data && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          <div className="kpis">
            <Stat label="Customers" value={data.insights.total} />
            <Stat
              label="New customers"
              value={data.insights.newCustomers}
              hint="first message ever in this period"
            />
            <Stat
              label="Returning customers"
              value={data.insights.returningCustomers}
            />
            <Stat
              label="Frequent, no booking"
              value={data.insights.frequentNoBooking.length}
              hint="10+ messages, no PNR created"
            />
          </div>

          <div className="card">
            <div className="chart-head">
              <h2>Ranking</h2>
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
            {data.customers.length === 0 ? (
              <p className="muted">No customer messages in this period.</p>
            ) : (
              <div className="table-wrap">
                <table className="table table-click">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Customer</th>
                      <th className="num">Messages</th>
                      <th className="num">Bot responses</th>
                      <th className="num">Active days</th>
                      <th className="num">Quotes</th>
                      <th className="num">Bookings</th>
                      <th>Last message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.customers.map((c, i) => (
                      <tr
                        key={c.participantId ?? i}
                        onClick={() =>
                          c.participantId && setSelected(c.participantId)
                        }
                        tabIndex={0}
                        onKeyDown={(e) =>
                          e.key === "Enter" &&
                          c.participantId &&
                          setSelected(c.participantId)
                        }
                      >
                        <td className="muted">{i + 1}</td>
                        <td>
                          <div className="strong">{who(c)}</div>
                          {c.displayName && (
                            <div className="muted small mono">
                              {c.phoneMasked ?? "number not stored"}
                            </div>
                          )}
                        </td>
                        <td className="num">{c.messages}</td>
                        <td className="num">{c.responses}</td>
                        <td className="num">{c.activeDays}</td>
                        <td className="num">{c.flightSearchResponses}</td>
                        <td className="num">
                          {c.bookingsRequested
                            ? `${c.bookingsSucceeded}/${c.bookingsRequested}`
                            : "—"}
                        </td>
                        <td>{lagosShort(c.lastInRange)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data.total > data.customers.length && (
                  <p className="muted small">
                    Showing {data.customers.length} of {data.total}. Export CSV
                    for the full list.
                  </p>
                )}
              </div>
            )}
            <p className="muted small">
              Bookings = PNRs created / booking requests, from personal chats.
              Bookings made inside a group are counted on the Groups page.
            </p>
          </div>

          <div className="grid-3">
            <InsightList
              title="Frequent, no booking"
              hint="10+ messages and no PNR created"
              rows={data.insights.frequentNoBooking}
              value={(c) => `${c.messages} msgs`}
              onPick={setSelected}
            />
            <InsightList
              title="Most quotes requested"
              hint="5+ flight-search replies"
              rows={data.insights.frequentQuotes}
              value={(c) => `${c.flightSearchResponses} quotes`}
              onPick={setSelected}
            />
            <InsightList
              title="Most documents sent"
              hint="3+ document/image replies"
              rows={data.insights.frequentDocuments}
              value={(c) => `${c.documentResponses} docs`}
              onPick={setSelected}
            />
          </div>
        </div>
      )}
      {selected && (
        <CustomerDrawer id={selected} q={q} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}

function InsightList({
  title,
  hint,
  rows,
  value,
  onPick,
}: {
  title: string;
  hint: string;
  rows: Customer[];
  value: (c: Customer) => string;
  onPick: (id: string) => void;
}) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <div className="muted small">{hint}</div>
      {rows.length === 0 ? (
        <p className="muted small">None in this period.</p>
      ) : (
        <ul className="insight-list">
          {rows.map((c, i) => (
            <li key={c.participantId ?? i}>
              <button
                className="link-btn"
                onClick={() => c.participantId && onPick(c.participantId)}
              >
                {who(c)}
              </button>
              <span className="muted small">{value(c)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CustomerDrawer({
  id,
  q,
  onClose,
}: {
  id: string;
  q: string;
  onClose: () => void;
}) {
  const { me, api } = useOps();
  const { data, error } = useAnalytics<Detail>(
    `/api/ops/whatsapp/analytics/customers/${encodeURIComponent(id)}`,
    q,
  );
  const [revealOpen, setRevealOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);

  const reveal = async () => {
    setRevealError(null);
    try {
      const r = await api<{ phone: string }>(
        `/api/ops/whatsapp/analytics/customers/${encodeURIComponent(id)}/reveal`,
        { method: "POST", body: JSON.stringify({ reason }) },
      );
      setPhone(r.phone);
      setRevealOpen(false);
    } catch (err) {
      setRevealError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <aside
        className="drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Customer detail"
      >
        <div className="chart-head">
          <h2>{data ? who(data) : "Customer"}</h2>
          <button
            className="btn btn-small btn-ghost"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        {error && <div className="error-text">{error}</div>}
        {data && (
          <div className="stack">
            <div className="mono">
              {phone ?? data.phoneMasked ?? "Number not stored"}
            </div>
            {!phone &&
              me.role === "ops_admin" &&
              data.canReveal &&
              !revealOpen && (
                <button
                  className="btn btn-small"
                  onClick={() => setRevealOpen(true)}
                >
                  Show full number
                </button>
              )}
            {revealOpen && (
              <div className="card notice stack">
                <label className="field">
                  Why do you need the full number? (recorded in the audit log)
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Customer asked us to call back about booking"
                  />
                </label>
                <div className="row gap-s">
                  <button
                    className="btn btn-small btn-primary"
                    disabled={reason.trim().length < 5}
                    onClick={reveal}
                  >
                    Show number
                  </button>
                  <button
                    className="btn btn-small btn-ghost"
                    onClick={() => setRevealOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
                {revealError && (
                  <div className="error-text small">{revealError}</div>
                )}
              </div>
            )}
            <div className="muted small">
              First seen {lagosShort(data.firstSeenAt)} · last seen{" "}
              {lagosShort(data.lastSeenAt)}
            </div>
            <h3>Messages per day</h3>
            <ColumnChart
              data={data.daily.map((d) => ({
                label: bucketLabel(d.t, "day"),
                tip: bucketTip(d.t, "day"),
                value: d.n,
              }))}
              valueLabel="Messages"
              height={150}
            />
            <h3>What the bot did for them</h3>
            <BarList
              items={data.byWorkflow.map((w) => ({
                label: WORKFLOW_LABELS[w.workflow] ?? w.workflow,
                value: w.n,
              }))}
              empty="No bot replies in this period."
            />
            <h3>Where they messaged</h3>
            <table className="table">
              <tbody>
                {data.chats.map((c, i) => (
                  <tr key={i}>
                    <td>{c.title}</td>
                    <td className="num">{c.messages}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </aside>
    </div>
  );
}
