"use client";

import Link from "next/link";
import { useOps } from "./OpsShell";
import { lagosDateTime } from "./format";
import { NAV, hrefFor } from "./nav";

// Phase 1 overview: live connection/bot state and today's counts from real
// data. The full card set and charts arrive with Messaging Analytics (Phase 2).
export default function Overview() {
  const { status, statusError } = useOps();
  return (
    <section className="stack-l">
      <div>
        <h1>Overview</h1>
        <p className="muted">Live state of the TDIS WhatsApp bot. Counts cover today in Lagos time{status ? ` (since ${lagosDateTime(status.todayStartsAt)})` : ""}.</p>
      </div>
      {statusError && <div className="card error-card">{statusError}</div>}
      {status && (
        <>
          <div className="kpis kpis-wide">
            <Card label="Messages received" value={status.today.received} />
            <Card label="Messages sent" value={status.today.sent} />
            <Card label="Messages answered" value={status.today.answered} hint="incoming messages the bot replied to" />
            <Card label="Ignored / filtered" value={status.today.ignored} hint="e.g. group chatter without @tdisbot" />
            <Card label="Failed deliveries" value={status.today.failedSends} tone={status.today.failedSends ? "danger" : undefined} />
            <Card label="Deferred (paused)" value={status.today.deferred} tone={status.today.deferred ? "warn" : undefined} />
          </div>
          <div className="card">
            <h2>Coming next</h2>
            <ul className="next-list">
              {NAV.filter((n) => n.phase > 1).map((n) => (
                <li key={n.slug}>
                  <Link href={hrefFor(n.slug)}>{n.label}</Link> <span className="nav-phase">Phase {n.phase}</span>
                  <div className="muted small">{n.summary}</div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}

function Card({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: "danger" | "warn" }) {
  return (
    <div className={`kpi card ${tone ? `kpi-${tone}` : ""}`}>
      <div className="kpi-value">{value.toLocaleString("en-NG")}</div>
      <div className="kpi-label">{label}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}
