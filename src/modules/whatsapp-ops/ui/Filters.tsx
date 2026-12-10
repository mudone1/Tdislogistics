"use client";

import { useCallback, useEffect, useState } from "react";
import { useOps } from "./OpsShell";

// One row of filters above every analytics page: date range (Lagos time),
// chat type, and CSV export. The choice is kept while moving between pages.

export type Preset =
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "thisMonth"
  | "prevMonth"
  | "custom";
export type Kind = "all" | "PERSONAL" | "GROUP";
export interface Filters {
  range: Preset;
  from: string;
  to: string;
  kind: Kind;
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last7", label: "Last 7 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "thisMonth", label: "This month" },
  { value: "prevMonth", label: "Previous month" },
  { value: "custom", label: "Custom range" },
];

const KEY = "tdis-ops-filters";

function lagosToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(
    new Date(),
  );
}

export function useFilters(
  defaults: Partial<Filters> = {},
): [Filters, (f: Partial<Filters>) => void, string] {
  const [f, setF] = useState<Filters>(() => ({
    range: "last7",
    from: lagosToday(),
    to: lagosToday(),
    kind: "all",
    ...defaults,
  }));
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
      if (saved && typeof saved === "object")
        setF((cur) => ({ ...cur, ...saved }));
    } catch {
      /* ignore */
    }
  }, []);
  const update = useCallback((patch: Partial<Filters>) => {
    setF((cur) => {
      const next = { ...cur, ...patch };
      sessionStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const q = new URLSearchParams({
    range: f.range,
    kind: f.kind,
    ...(f.range === "custom" ? { from: f.from, to: f.to } : {}),
  }).toString();
  return [f, update, q];
}

export function FilterBar({
  filters,
  onChange,
  showKind = true,
  exportType,
  rangeLabel,
}: {
  filters: Filters;
  onChange: (f: Partial<Filters>) => void;
  showKind?: boolean;
  exportType?: "messaging" | "customers" | "groups";
  rangeLabel?: string;
}) {
  const { download } = useOps();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const today = lagosToday();
  const doExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const q = new URLSearchParams({
        type: exportType!,
        range: filters.range,
        kind: filters.kind,
        ...(filters.range === "custom"
          ? { from: filters.from, to: filters.to }
          : {}),
      });
      await download(`/api/ops/whatsapp/export?${q}`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };
  return (
    <div className="filterbar">
      <label className="filter">
        <span>Period</span>
        <select
          value={filters.range}
          onChange={(e) => onChange({ range: e.target.value as Preset })}
        >
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {filters.range === "custom" && (
        <>
          <label className="filter">
            <span>From</span>
            <input
              type="date"
              value={filters.from}
              max={today}
              onChange={(e) => onChange({ from: e.target.value })}
            />
          </label>
          <label className="filter">
            <span>To</span>
            <input
              type="date"
              value={filters.to}
              min={filters.from}
              max={today}
              onChange={(e) => onChange({ to: e.target.value })}
            />
          </label>
        </>
      )}
      {showKind && (
        <div className="filter">
          <span>Chats</span>
          <div className="segmented" role="group" aria-label="Chat type">
            {(["all", "PERSONAL", "GROUP"] as Kind[]).map((k) => (
              <button
                key={k}
                className={filters.kind === k ? "active" : ""}
                aria-pressed={filters.kind === k}
                onClick={() => onChange({ kind: k })}
              >
                {k === "all" ? "All" : k === "PERSONAL" ? "Personal" : "Groups"}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="filter-spacer" />
      {rangeLabel && (
        <span className="muted small">{rangeLabel} · Lagos time</span>
      )}
      {exportType && (
        <button
          className="btn btn-small"
          onClick={doExport}
          disabled={exporting}
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      )}
      {exportError && <span className="error-text small">{exportError}</span>}
    </div>
  );
}

// Fetch helper for analytics pages: refetches when the query changes.
export function useAnalytics<T>(
  path: string,
  q: string,
  enabled = true,
): {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
} {
  const { api } = useOps();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    api<T>(`${path}?${q}`)
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(null);
        }
      })
      .catch(
        (err) =>
          !cancelled &&
          setError(err instanceof Error ? err.message : String(err)),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [api, path, q, enabled, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}
