"use client";

import { useState } from "react";
import { useOps } from "./OpsShell";
import { BarList, ChartCard, LineChart, Stat } from "./charts";
import { FilterBar, useAnalytics, useFilters } from "./Filters";
import { bucketLabel, bucketTip, lagosShort } from "./labels";

interface Item {
  id: string;
  occurredAt: string;
  chat: string;
  conversationKind: string;
  source: string;
  trigger: string;
  page: number | null;
  kind: string;
  readable: boolean | null;
  checkLevel: string;
  checkNotes: string[];
  passengerCount: number;
  hasPnr: boolean;
  hasTicketNumber: boolean;
  hasDateOfBirth: boolean;
  replied: boolean;
  canViewReply: boolean;
  error: string | null;
  durationMs: number | null;
  reviewStatus: string;
  reviewReason: string | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

interface ExtractionData {
  bucket: "hour" | "day" | "month";
  summary: {
    attempts: number;
    documents: number;
    ids: number;
    tickets: number;
    notes: number;
    notDocuments: number;
    unreadable: number;
    errors: number;
    readPct: number | null;
    medianMs: number | null;
    p90Ms: number | null;
    openReviews: number;
  };
  byLevel: Record<string, number>;
  bySource: Record<string, number>;
  series: { t: string; read: number; problems: number }[];
  items: Item[];
}

const KIND_LABEL: Record<string, string> = {
  ID: "Passport / ID",
  TICKET: "Ticket",
  NOTE: "Name list",
  NONE: "Not a document",
  ERROR: "Failed",
};
const SOURCE_LABEL: Record<string, string> = {
  PHOTO: "Photo",
  PDF: "PDF",
  FILE_IMAGE: "Photo sent as file",
};
const LEVEL_LABEL: Record<string, string> = {
  HIGH: "High",
  MEDIUM: "Check",
  LOW: "Low",
  NONE: "—",
};
const LEVEL_TONE: Record<string, string> = {
  HIGH: "ok",
  MEDIUM: "warn",
  LOW: "danger",
  NONE: "neutral",
};
const LEVEL_ICON: Record<string, string> = {
  HIGH: "✓",
  MEDIUM: "!",
  LOW: "✕",
  NONE: "",
};
const REVIEW_LABEL: Record<string, string> = {
  PENDING: "Needs review",
  CONFIRMED: "Confirmed",
  CORRECTED: "Corrected",
  DISMISSED: "Dismissed",
  NOT_NEEDED: "No review needed",
};

const VIEWS = [
  { value: "open", label: "Needs review" },
  { value: "all", label: "All" },
  { value: "ID", label: "IDs" },
  { value: "TICKET", label: "Tickets" },
  { value: "NOTE", label: "Name lists" },
  { value: "ERROR", label: "Failed" },
];

const secs = (ms: number | null) =>
  ms == null ? null : `${(ms / 1000).toFixed(1)}s`;

export default function Extraction() {
  const [filters, setFilters, q] = useFilters();
  const [view, setView] = useState("open");
  const viewQ =
    view === "open" ? "&review=open" : view === "all" ? "" : `&kind=${view}`;
  const { data, error, loading, reload } = useAnalytics<ExtractionData>(
    "/api/ops/whatsapp/extraction",
    `${q}${viewQ}`,
  );
  const s = data?.summary;

  return (
    <section className="stack-l">
      <div>
        <h1>Document &amp; Image Extraction</h1>
        <p className="muted">
          Passports and IDs, tickets, and handwritten or typed name lists the
          bot read, from photos and PDFs. Images are never stored. The check
          level comes from fixed rules (for example &quot;PNR found and the
          reply starts with it&quot;), not a model score.
        </p>
      </div>
      <FilterBar filters={filters} onChange={setFilters} showKind={false} />
      {error && <div className="card error-card">{error}</div>}
      {data && s && (
        <div className={`stack-l ${loading ? "is-loading" : ""}`}>
          <div className="kpis">
            <Stat
              label="Documents read"
              value={s.documents}
              hint={`${s.ids} IDs · ${s.tickets} tickets · ${s.notes} name lists`}
            />
            <Stat
              label="Read successfully"
              value={s.readPct}
              suffix="%"
              hint={`${s.unreadable} unreadable · ${s.errors} failed`}
              tone={s.errors ? "warn" : undefined}
            />
            <Stat
              label="Waiting for review"
              value={s.openReviews}
              tone={s.openReviews ? "warn" : undefined}
              hint="all dates"
            />
            <Stat
              label="Median reading time"
              value={secs(s.medianMs)}
              hint={
                s.p90Ms != null
                  ? `90% within ${secs(s.p90Ms)}`
                  : "nothing read yet"
              }
            />
          </div>

          <div className="grid-2">
            <ChartCard
              title="Documents read over time"
              subtitle="Read successfully vs unreadable or failed"
              table={
                <table className="table">
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th className="num">Read</th>
                      <th className="num">Unreadable / failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.series.map((p) => (
                      <tr key={p.t}>
                        <td>{bucketTip(p.t, data.bucket)}</td>
                        <td className="num">{p.read}</td>
                        <td className="num">{p.problems}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            >
              <LineChart
                points={data.series}
                series={[
                  { key: "read", label: "Read", color: "var(--series-1)" },
                  {
                    key: "problems",
                    label: "Unreadable / failed",
                    color: "var(--series-2)",
                  },
                ]}
                tickLabel={(t) => bucketLabel(t, data.bucket)}
                tipLabel={(t) => bucketTip(t, data.bucket)}
                height={200}
              />
            </ChartCard>
            <div className="stack">
              <ChartCard
                title="Check level"
                subtitle="Documents the bot recognised"
              >
                <BarList
                  items={["HIGH", "MEDIUM", "LOW"].map((l) => ({
                    label:
                      l === "HIGH"
                        ? "High: everything found"
                        : l === "MEDIUM"
                          ? "Check: usable, worth a look"
                          : "Low: nothing usable",
                    value: data.byLevel[l] ?? 0,
                  }))}
                />
              </ChartCard>
              <ChartCard title="How documents arrived">
                <BarList
                  items={Object.entries(data.bySource).map(([k, v]) => ({
                    label: SOURCE_LABEL[k] ?? k,
                    value: v,
                  }))}
                  empty="Nothing in this period."
                />
              </ChartCard>
            </div>
          </div>

          <div className="card">
            <div className="chart-head">
              <h2>Extraction log</h2>
              <div className="segmented" role="group" aria-label="Show">
                {VIEWS.map((v) => (
                  <button
                    key={v.value}
                    className={view === v.value ? "active" : ""}
                    aria-pressed={view === v.value}
                    onClick={() => setView(v.value)}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
            {data.items.length === 0 ? (
              <p className="muted">
                {view === "open"
                  ? "Nothing waiting for review in this period."
                  : "No extractions in this period."}
              </p>
            ) : (
              <div className="stack">
                {data.items.map((it) => (
                  <ExtractionRow key={it.id} item={it} onChanged={reload} />
                ))}
                {data.items.length >= 200 && (
                  <p className="muted small">
                    Showing the latest 200. Narrow the period to see older ones.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ExtractionRow({
  item,
  onChanged,
}: {
  item: Item;
  onChanged: () => void;
}) {
  const { me, api } = useOps();
  const isAdmin = me.role === "ops_admin";
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const decide = async (decision: "CONFIRMED" | "CORRECTED" | "DISMISSED") => {
    setBusy(true);
    setErr(null);
    try {
      await api(
        `/api/ops/whatsapp/extraction/${encodeURIComponent(item.id)}/review`,
        { method: "POST", body: JSON.stringify({ decision, note }) },
      );
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const showReply = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ reply: string }>(
        `/api/ops/whatsapp/extraction/${encodeURIComponent(item.id)}/reply`,
        { method: "POST", body: JSON.stringify({ reason }) },
      );
      setReply(r.reply);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const facts = [
    item.passengerCount
      ? `${item.passengerCount} ${item.passengerCount === 1 ? "name" : "names"}`
      : null,
    item.kind === "TICKET"
      ? item.hasPnr
        ? "PNR found"
        : item.hasTicketNumber
          ? "ticket number only"
          : "no PNR"
      : null,
    item.hasDateOfBirth ? "date of birth" : null,
  ].filter(Boolean);

  return (
    <div className={`xrow ${open ? "xrow-open" : ""}`}>
      <button
        className="xrow-head"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className={`pill pill-${LEVEL_TONE[item.checkLevel]}`}>
          {LEVEL_ICON[item.checkLevel]} {LEVEL_LABEL[item.checkLevel]}
        </span>
        <span className="strong">{KIND_LABEL[item.kind] ?? item.kind}</span>
        <span className="muted small">
          {SOURCE_LABEL[item.source] ?? item.source}
          {item.page ? ` p.${item.page}` : ""}
          {item.trigger === "COMMAND" ? " · Extract command" : ""}
        </span>
        <span className="muted small xrow-chat">{item.chat}</span>
        <span className="xrow-spacer" />
        {item.reviewStatus !== "NOT_NEEDED" && (
          <span
            className={`pill pill-${item.reviewStatus === "PENDING" ? "warn" : "neutral"}`}
          >
            {REVIEW_LABEL[item.reviewStatus]}
          </span>
        )}
        <span className="muted small">{lagosShort(item.occurredAt)}</span>
      </button>
      {open && (
        <div className="xrow-body stack">
          <div className="small">
            {facts.length ? facts.join(" · ") : "No details found"} ·{" "}
            {item.replied ? "bot replied" : "no reply sent"}
            {item.durationMs ? ` · ${secs(item.durationMs)}` : ""}
          </div>
          {item.checkNotes.length > 0 && (
            <ul className="small xrow-notes">
              {item.checkNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {item.error && <div className="error-text small">{item.error}</div>}
          {item.reviewedAt && (
            <div className="muted small">
              {REVIEW_LABEL[item.reviewStatus]} by{" "}
              {item.reviewedByEmail ?? "an admin"} on{" "}
              {lagosShort(item.reviewedAt)}
              {item.reviewNote ? `: “${item.reviewNote}”` : ""}
            </div>
          )}

          {reply != null && <pre className="xrow-reply">{reply}</pre>}
          {isAdmin && item.canViewReply && reply == null && (
            <div className="row gap-s">
              <input
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason to see the reply (recorded)"
                aria-label="Reason to see the reply"
              />
              <button
                className="btn btn-small"
                disabled={busy || reason.trim().length < 5}
                onClick={showReply}
              >
                Show what the bot replied
              </button>
            </div>
          )}
          {!item.canViewReply && item.replied && (
            <div className="muted small">
              The reply text isn&apos;t stored (OPS_DATA_KEY not set on the
              bot). Check the WhatsApp chat instead.
            </div>
          )}

          {isAdmin && (
            <div className="stack">
              <input
                className="input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note (required for Corrected), e.g. surname misspelt"
                aria-label="Review note"
              />
              <div className="row gap-s">
                <button
                  className="btn btn-small btn-ok"
                  disabled={busy}
                  onClick={() => decide("CONFIRMED")}
                >
                  Confirm correct
                </button>
                <button
                  className="btn btn-small"
                  disabled={busy || note.trim().length < 3}
                  onClick={() => decide("CORRECTED")}
                >
                  Mark corrected
                </button>
                <button
                  className="btn btn-small btn-ghost"
                  disabled={busy}
                  onClick={() => decide("DISMISSED")}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {err && <div className="error-text small">{err}</div>}
        </div>
      )}
    </div>
  );
}
