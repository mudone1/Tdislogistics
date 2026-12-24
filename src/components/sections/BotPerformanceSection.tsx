"use client";

import { useCallback, useEffect, useState } from "react";
import { staffFetch } from "@/modules/staff/ui/staffClient";
import "./airlineConnector.css";

// How the WhatsApp bot is doing: quotes, bookings, issued tickets,
// reschedules and ValueJet ticket openings, per day and per airline.

interface DayRow {
  date: string;
  quotes: number;
  quotesFailed: number;
  held: number;
  bookFailed: number;
  issued: number;
  reschedules: number;
  opens: number;
}

interface Stats {
  days: number;
  since: string;
  totals: {
    quotes: { answered: number; failed: number; withPrices: number; avgSeconds: number | null };
    bookings: { held: number; failed: number; cancelled: number; avgSeconds: number | null };
    issued: { count: number; value: number };
    voided: { count: number; value: number };
    reschedules: { total: number; byResult: Record<string, number> };
    opens: { done: number; failed: number };
  };
  byDay: DayRow[];
  byAirline: { airline: string; held: number; failed: number; issued: number; issuedValue: number; voided: number; reschedules: number }[];
  topRoutes: { route: string; count: number }[];
}

const AIRLINE: Record<string, string> = {
  UNITED: "United Nigeria",
  ENUGU: "Enugu Air",
  RANO: "Rano Air",
  XEJET: "XeJet",
  VALUEJET: "ValueJet",
};

const RESULT: Record<string, string> = {
  quote: "Price sent (advise issuance)",
  done: "Rescheduled (free change)",
  free: "Free change asked (Y/N)",
  mail: "Mail to airline",
  choose: "Asked to pick a time",
  failed: "Failed",
};

const num = (n: number) => n.toLocaleString("en-US");
const naira = (n: number) => `₦${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const secs = (s: number | null) => (s == null ? "—" : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Card({ title, value, lines }: { title: string; value: string; lines: string[] }) {
  return (
    <div className="bp-card">
      <div className="bp-card-title">{title}</div>
      <div className="bp-card-value">{value}</div>
      {lines.map((l) => (
        <div key={l} className="bp-card-line">
          {l}
        </div>
      ))}
    </div>
  );
}

export default function BotPerformanceSection() {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    const res = await staffFetch(`/api/staff/bot-performance?days=${days}`);
    if (!res.ok) {
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't load the figures");
      return;
    }
    setStats((await res.json()) as Stats);
  }, [days]);

  useEffect(() => {
    setStats(null);
    load();
  }, [load]);

  const t = stats?.totals;
  const quotes = t ? t.quotes.answered + t.quotes.failed : 0;
  const bookings = t ? t.bookings.held + t.bookings.failed : 0;
  const peak = stats ? Math.max(1, ...stats.byDay.map((d) => Math.max(d.quotes, d.held + d.bookFailed, d.issued))) : 1;

  return (
    <div className="ac-page">
      <div className="ac-intro">
        <h2>Bot Performance</h2>
        <p>What the WhatsApp bot did and how often it worked. Reschedules and ticket openings are counted from 13 Dec 2026.</p>
      </div>
      <div className="bb-bar">
        <div className="bb-filters">
          {[7, 30, 90].map((d) => (
            <button key={d} className={`ac-btn ghost${days === d ? " on" : ""}`} onClick={() => setDays(d)}>
              Last {d} days
            </button>
          ))}
          <button className="ac-btn ghost" onClick={load}>
            Refresh
          </button>
        </div>
      </div>
      {error && <div className="ac-error">{error}</div>}
      {!stats && !error && <div className="ac-loading">Loading…</div>}
      {stats && t && (
        <>
          <div className="bp-cards">
            <Card
              title="Quotes (Q)"
              value={num(quotes)}
              lines={[`${pct(t.quotes.answered, quotes)} answered`, `${num(t.quotes.withPrices)} with prices`, `Average reply ${secs(t.quotes.avgSeconds)}`]}
            />
            <Card
              title="Bookings (B)"
              value={num(t.bookings.held)}
              lines={[`on hold, ${pct(t.bookings.held, bookings)} of ${num(bookings)} tried`, `${num(t.bookings.failed)} failed`, `Average booking ${secs(t.bookings.avgSeconds)}`]}
            />
            <Card title="Tickets issued" value={num(t.issued.count)} lines={[`${naira(t.issued.value)} issued value`, `${pct(t.issued.count, t.bookings.held)} of holds`]} />
            <Card title="Tickets voided" value={num(t.voided.count)} lines={[`${naira(t.voided.value)} voided value`, "Counted from 24 Dec 2026"]} />
            <Card
              title="Reschedules (R)"
              value={num(t.reschedules.total)}
              lines={Object.entries(t.reschedules.byResult).map(([k, n]) => `${num(n)} ${RESULT[k] ?? k}`)}
            />
            <Card title="Open ticket (ValueJet)" value={num(t.opens.done + t.opens.failed)} lines={[`${num(t.opens.done)} opened`, `${num(t.opens.failed)} failed`]} />
          </div>

          <h3 className="bp-h">Per day</h3>
          <div className="bp-legend">
            <span className="q" /> Quotes <span className="b" /> Bookings <span className="i" /> Issued
          </div>
          <div className="bp-chart">
            {stats.byDay.map((d) => (
              <div
                key={d.date}
                className="bp-day"
                title={`${dayLabel(d.date)}: ${d.quotes} quotes (${d.quotesFailed} failed), ${d.held} held, ${d.bookFailed} booking failures, ${d.issued} issued, ${d.reschedules} reschedules, ${d.opens} openings`}
              >
                <div className="bp-bars">
                  <span className="q" style={{ height: `${(d.quotes / peak) * 100}%` }} />
                  <span className="b" style={{ height: `${((d.held + d.bookFailed) / peak) * 100}%` }} />
                  <span className="i" style={{ height: `${(d.issued / peak) * 100}%` }} />
                </div>
                {(stats.days <= 30 || d.date.endsWith("-01") || d.date.endsWith("-15")) && <div className="bp-day-label">{dayLabel(d.date)}</div>}
              </div>
            ))}
          </div>

          <h3 className="bp-h">Per airline</h3>
          {stats.byAirline.length === 0 ? (
            <div className="ac-loading">No bookings in this period.</div>
          ) : (
            <div className="bb-table-wrap">
              <table className="bb-table bp-table">
                <thead>
                  <tr>
                    <th>Airline</th>
                    <th>On hold</th>
                    <th>Failed</th>
                    <th>Success</th>
                    <th>Issued</th>
                    <th>Issued value</th>
                    <th>Voided</th>
                    <th>Reschedules</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.byAirline.map((a) => (
                    <tr key={a.airline}>
                      <td>{AIRLINE[a.airline] ?? a.airline}</td>
                      <td>{num(a.held)}</td>
                      <td>{num(a.failed)}</td>
                      <td>{pct(a.held, a.held + a.failed)}</td>
                      <td>{num(a.issued)}</td>
                      <td>{naira(a.issuedValue)}</td>
                      <td>{num(a.voided)}</td>
                      <td>{num(a.reschedules)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="bp-h">Most quoted routes (with prices)</h3>
          {stats.topRoutes.length === 0 ? (
            <div className="ac-loading">No priced quotes in this period.</div>
          ) : (
            <div className="bp-routes">
              {stats.topRoutes.map((r) => (
                <div key={r.route} className="bp-route">
                  <span>{r.route}</span>
                  <b>{num(r.count)}</b>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
