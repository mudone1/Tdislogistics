"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Small hand-drawn SVG charts for the ops dashboard (no chart library).
// Colours come from CSS variables in ops.css (--series-1/2, --seq-*), which
// have separate light and dark steps validated for contrast and colour
// blindness. Every chart has a hover tooltip and a table view.

function useWidth<T extends HTMLElement>(): [
  React.RefObject<T | null>,
  number,
] {
  const ref = useRef<T>(null);
  // 0 until measured, so the chart never forces its card wider than the screen.
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setW(Math.floor(e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const fmt = (v: number) => v.toLocaleString("en-NG");
const compact = (v: number) =>
  v >= 10_000 ? `${Math.round(v / 1000)}K` : fmt(v);

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

export function ChartCard({
  title,
  subtitle,
  children,
  table,
  actions,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  table?: ReactNode;
  actions?: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div className="card chart-card">
      <div className="chart-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <div className="muted small">{subtitle}</div>}
        </div>
        <div className="row gap-s">
          {actions}
          {table && (
            <button
              className="btn btn-small btn-ghost"
              onClick={() => setShowTable((s) => !s)}
              aria-pressed={showTable}
            >
              {showTable ? "Chart" : "Table"}
            </button>
          )}
        </div>
      </div>
      {showTable ? <div className="table-wrap">{table}</div> : children}
    </div>
  );
}

export function Legend({
  items,
}: {
  items: { label: string; color: string }[];
}) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span className="legend-swatch" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

function Tooltip({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  width: number;
  children: ReactNode;
}) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="chart-tip" style={{ left, top: y }} role="status">
      {children}
    </div>
  );
}

// ─── Line chart over time (one or two series of the same unit) ───
export interface TimeSeries {
  key: string;
  label: string;
  color: string;
}

export function LineChart({
  points,
  series,
  tickLabel,
  tipLabel,
  height = 220,
}: {
  points: { t: string; [k: string]: number | string }[];
  series: TimeSeries[];
  tickLabel: (t: string) => string;
  tipLabel: (t: string) => string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 44, r: 16, t: 12, b: 28 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = niceMax(
    Math.max(
      1,
      ...points.flatMap((p) => series.map((s) => Number(p[s.key]) || 0)),
    ),
  );
  const x = (i: number) =>
    pad.l + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const ticks = [0, max / 2, max];
  const every = Math.max(
    1,
    Math.ceil(points.length / Math.max(2, Math.floor(iw / 70))),
  );

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - box.left) / box.width;
    setHover(Math.round(rel * (points.length - 1)));
  };

  return (
    <div ref={ref} className="chart">
      {series.length > 1 && <Legend items={series} />}
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${series.map((s) => s.label).join(" and ")} over time`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={pad.l}
                x2={width - pad.r}
                y1={y(t)}
                y2={y(t)}
                className="grid"
              />
              <text
                x={pad.l - 8}
                y={y(t) + 4}
                textAnchor="end"
                className="axis"
              >
                {compact(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % every === 0 ? (
              <text
                key={p.t}
                x={x(i)}
                y={height - 8}
                textAnchor="middle"
                className="axis"
              >
                {tickLabel(p.t)}
              </text>
            ) : null,
          )}
          {series.map((s) => (
            <g key={s.key}>
              <path
                d={`M${points.map((p, i) => `${x(i)},${y(Number(p[s.key]) || 0)}`).join("L")}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`}
                fill={s.color}
                opacity={0.08}
              />
              <polyline
                points={points
                  .map((p, i) => `${x(i)},${y(Number(p[s.key]) || 0)}`)
                  .join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          ))}
          {hover != null && points[hover] && (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={pad.t}
                y2={pad.t + ih}
                className="crosshair"
              />
              {series.map((s) => (
                <circle
                  key={s.key}
                  cx={x(hover)}
                  cy={y(Number(points[hover][s.key]) || 0)}
                  r={4.5}
                  fill={s.color}
                  stroke="var(--surface)"
                  strokeWidth={2}
                />
              ))}
            </g>
          )}
          <rect
            x={pad.l}
            y={pad.t}
            width={iw}
            height={ih}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}
      {hover != null && points[hover] && (
        <Tooltip x={x(hover)} y={pad.t} width={width}>
          <div className="tip-title">{tipLabel(points[hover].t)}</div>
          {series.map((s) => (
            <div key={s.key} className="tip-row">
              <span className="legend-swatch" style={{ background: s.color }} />{" "}
              {s.label}: <b>{fmt(Number(points[hover][s.key]) || 0)}</b>
            </div>
          ))}
        </Tooltip>
      )}
    </div>
  );
}

// ─── Columns for a fixed set of categories (e.g. 24 hours) ───
export function ColumnChart({
  data,
  valueLabel,
  height = 180,
  highlightMax = true,
}: {
  data: { label: string; tip: string; value: number }[];
  valueLabel: string;
  height?: number;
  highlightMax?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 36, r: 8, t: 18, b: 24 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const band = iw / Math.max(1, data.length);
  const bw = Math.min(24, Math.max(3, band - 2));
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const maxIdx = data.reduce((b, d, i) => (d.value > data[b].value ? i : b), 0);
  const every = Math.max(
    1,
    Math.ceil(data.length / Math.max(2, Math.floor(iw / 34))),
  );
  return (
    <div ref={ref} className="chart">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={valueLabel}>
          {[0, max].map((t) => (
            <g key={t}>
              <line
                x1={pad.l}
                x2={width - pad.r}
                y1={y(t)}
                y2={y(t)}
                className="grid"
              />
              <text
                x={pad.l - 6}
                y={y(t) + 4}
                textAnchor="end"
                className="axis"
              >
                {compact(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = pad.l + band * i + band / 2;
            const h = Math.max(0, pad.t + ih - y(d.value));
            const r = Math.min(4, h / 2, bw / 2);
            const top = y(d.value);
            const x0 = cx - bw / 2;
            return (
              <g
                key={d.label}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <rect
                  x={pad.l + band * i}
                  y={pad.t}
                  width={band}
                  height={ih}
                  fill="transparent"
                />
                {h > 0 && (
                  <path
                    d={`M${x0},${top + h}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${top + h}Z`}
                    fill="var(--series-1)"
                    opacity={hover == null || hover === i ? 1 : 0.55}
                  />
                )}
                {highlightMax && i === maxIdx && d.value > 0 && (
                  <text
                    x={cx}
                    y={top - 5}
                    textAnchor="middle"
                    className="axis strong"
                  >
                    {fmt(d.value)}
                  </text>
                )}
                {i % every === 0 && (
                  <text
                    x={cx}
                    y={height - 7}
                    textAnchor="middle"
                    className="axis"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && data[hover] && (
        <Tooltip x={pad.l + band * hover + band / 2} y={pad.t} width={width}>
          <div className="tip-title">{data[hover].tip}</div>
          <div className="tip-row">
            {valueLabel}: <b>{fmt(data[hover].value)}</b>
          </div>
        </Tooltip>
      )}
    </div>
  );
}

// ─── Horizontal bars with the value at the tip (HTML, wraps long names) ───
export function BarList({
  items,
  empty = "Nothing in this period.",
}: {
  items: { label: string; value: number; tip?: string }[];
  empty?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="muted small">{empty}</p>;
  return (
    <div className="barlist">
      {items.map((i) => (
        <div
          key={i.label}
          className="barlist-row"
          title={i.tip ?? `${i.label}: ${fmt(i.value)}`}
        >
          <div className="barlist-label">{i.label}</div>
          <div className="barlist-track">
            <div
              className="barlist-bar"
              style={{ width: `${(i.value / max) * 100}%` }}
            />
            <span className="barlist-value">{fmt(i.value)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Day × hour heatmap (sequential single-hue ramp) ───
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SEQ = [
  "var(--seq-0)",
  "var(--seq-1)",
  "var(--seq-2)",
  "var(--seq-3)",
  "var(--seq-4)",
  "var(--seq-5)",
];

export function Heatmap({
  cells,
}: {
  cells: { dow: number; hour: number; n: number }[];
}) {
  const [hover, setHover] = useState<{ dow: number; hour: number } | null>(
    null,
  );
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const c of cells) grid[c.dow][c.hour] += c.n;
  const max = Math.max(0, ...grid.flat());
  const step = (v: number) =>
    v === 0 || max === 0 ? 0 : 1 + Math.min(4, Math.floor((v / max) * 4.999));
  // Monday first, as people read a working week.
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <div className="heatmap-wrap">
      <div
        className="heatmap"
        role="img"
        aria-label="Incoming messages by day of week and hour (Lagos time)"
      >
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="hm-hour">
            {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
          </div>
        ))}
        {order.map((d) => [
          <div key={`d${d}`} className="hm-day">
            {DAY_SHORT[d]}
          </div>,
          ...grid[d].map((v, h) => (
            <div
              key={`${d}-${h}`}
              className={`hm-cell ${hover?.dow === d && hover.hour === h ? "hm-active" : ""}`}
              style={{ background: SEQ[step(v)] }}
              title={`${DAY_SHORT[d]} ${String(h).padStart(2, "0")}:00 — ${fmt(v)} messages`}
              onPointerEnter={() => setHover({ dow: d, hour: h })}
              onPointerLeave={() => setHover(null)}
            />
          )),
        ])}
      </div>
      <div className="hm-legend muted small">
        <span>Fewer</span>
        {SEQ.map((c) => (
          <span key={c} className="hm-cell hm-key" style={{ background: c }} />
        ))}
        <span>More{max ? ` (max ${fmt(max)} in one hour slot)` : ""}</span>
        {hover && (
          <span className="hm-readout">
            {DAY_SHORT[hover.dow]} {String(hover.hour).padStart(2, "0")}:00–
            {String(hover.hour).padStart(2, "0")}:59 ·{" "}
            <b>{fmt(grid[hover.dow][hover.hour])}</b> messages
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Stat tile with an optional change vs the previous period ───
export function Stat({
  label,
  value,
  hint,
  change,
  upIsGood = true,
  tone,
  suffix,
}: {
  label: string;
  value: number | string | null;
  hint?: string;
  change?: number | null;
  upIsGood?: boolean;
  tone?: "danger" | "warn";
  suffix?: string;
}) {
  const shown =
    value == null ? "—" : typeof value === "number" ? fmt(value) : value;
  let delta: ReactNode = null;
  if (change !== undefined) {
    if (change === null)
      delta = <span className="delta muted">new vs previous period</span>;
    else if (change === 0)
      delta = <span className="delta muted">no change</span>;
    else {
      const good = change > 0 === upIsGood;
      delta = (
        <span className={`delta ${good ? "delta-good" : "delta-bad"}`}>
          {change > 0 ? "▲" : "▼"} {Math.abs(change)}% vs previous
        </span>
      );
    }
  }
  return (
    <div className={`kpi card ${tone ? `kpi-${tone}` : ""}`}>
      <div className="kpi-value">
        {shown}
        {suffix && value != null && (
          <span className="kpi-suffix">{suffix}</span>
        )}
      </div>
      <div className="kpi-label">{label}</div>
      {delta}
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}
