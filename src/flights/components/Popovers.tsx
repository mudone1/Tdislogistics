"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AIRPORT_ALIASES } from "@/modules/travel-assistant/parser/aliases";
import { AIRPORTS } from "@/flights/lib/airports";
import { AIRLINE_CHOICES, type AirlineChoice } from "@/flights/lib/airlines";
import { CABIN_CHOICES, MAX_PASSENGERS, totalPassengers, type CabinChoice, type Passengers } from "@/flights/features/search/model";

function useOutsideClose(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const t = setTimeout(() => document.addEventListener("mousedown", down), 0);
    document.addEventListener("keydown", key);
    return () => { clearTimeout(t); document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [ref, onClose]);
}

export function AirportPicker({ exclude, onPick, onClose, style }: {
  exclude: string | null; onPick: (code: string) => void; onClose: () => void; style: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [kb, setKb] = useState(0);
  useOutsideClose(ref, onClose);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return AIRPORTS.filter((a) => a.code !== exclude).filter((a) =>
      !s || a.code.toLowerCase().startsWith(s) || a.city.toLowerCase().includes(s) || a.name.toLowerCase().includes(s) ||
      Object.entries(AIRPORT_ALIASES).some(([k, v]) => v === a.code && k.startsWith(s))
    );
  }, [q, exclude]);
  const active = Math.min(kb, Math.max(0, items.length - 1));

  return (
    <div className="pop" role="dialog" aria-label="Choose an airport" ref={ref} style={style}>
      <input
        className="q" autoFocus placeholder="City, airport or code" aria-label="Search airports" value={q}
        onChange={(e) => { setQ(e.target.value); setKb(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { setKb(Math.min(active + 1, items.length - 1)); e.preventDefault(); }
          if (e.key === "ArrowUp") { setKb(Math.max(active - 1, 0)); e.preventDefault(); }
          if (e.key === "Enter" && items[active]) { onPick(items[active]!.code); e.preventDefault(); }
        }}
      />
      <div className="ap-list" role="listbox">
        {items.length === 0 && <div style={{ padding: 12, color: "#6b7c89" }}>No airport found</div>}
        {items.map((a, i) => (
          <button type="button" role="option" aria-selected={i === active} key={a.code} className={`ap-item ${i === active ? "kb" : ""}`} onClick={() => onPick(a.code)}>
            <b>{a.code}</b>
            <span>{a.city}<small>{a.name}</small></span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PassengerPicker({ value, onChange, onClose, style }: {
  value: Passengers; onChange: (p: Passengers) => void; onClose: () => void; style: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, onClose);
  const total = totalPassengers(value);
  const rows: [keyof Passengers, string, string][] = [
    ["adults", "Adults", "12+ years"],
    ["children", "Children", "2–11 years"],
    ["infants", "Infants", "Under 2, on lap"],
  ];
  const change = (k: keyof Passengers, d: number) => {
    const next = { ...value, [k]: value[k] + d };
    if (next.infants > next.adults) next.infants = next.adults;
    onChange(next);
  };
  return (
    <div className="pop" role="dialog" aria-label="Passengers" ref={ref} style={style}>
      {rows.map(([k, label, sub]) => (
        <div className="pax-row" key={k}>
          <div><b>{label}</b><small>{sub}</small></div>
          <div className="step">
            <button type="button" aria-label={`Fewer ${label}`} disabled={k === "adults" ? value[k] <= 1 : value[k] <= 0} onClick={() => change(k, -1)}>−</button>
            <b aria-live="polite">{value[k]}</b>
            <button type="button" aria-label={`More ${label}`} disabled={total >= MAX_PASSENGERS || (k === "infants" && value.infants >= value.adults)} onClick={() => change(k, 1)}>+</button>
          </div>
        </div>
      ))}
      <button type="button" className="done" onClick={onClose}>Done</button>
    </div>
  );
}

// Choose the cabin: one choice, or every cabin. Picking closes the panel.
export function CabinPicker({ value, onChange, onClose, style }: {
  value: CabinChoice | null; onChange: (c: CabinChoice | null) => void; onClose: () => void; style: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, onClose);
  const options: { value: CabinChoice | null; label: string }[] = [{ value: null, label: "All cabins" }, ...CABIN_CHOICES];
  return (
    <div className="pop cab-pop" role="dialog" aria-label="Cabin" ref={ref} style={style}>
      <div role="radiogroup" aria-label="Cabin">
        {options.map((o) => (
          <button type="button" role="radio" aria-checked={value === o.value} key={o.label} className={`al-item${value === o.value ? " on" : ""}`}
            onClick={() => { onChange(o.value); onClose(); }}>
            <span className="box round" aria-hidden="true">{value === o.value ? "✓" : ""}</span>{o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Choose which airlines to search. None ticked = every airline for the route.
// Domestic routes list Nigeria's airlines; international routes list both
// groups (Nigerian airlines such as Air Peace fly international routes too).
export function AirlinePicker({ value, international, onChange, onClose, style }: {
  value: string[]; international: boolean | null; onChange: (ids: string[]) => void; onClose: () => void; style: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  useOutsideClose(ref, onClose);
  const s = q.trim().toLowerCase();
  const groups = (international === false ? ["Nigerian"] : international ? ["International", "Nigerian"] : ["Nigerian", "International"]) as AirlineChoice["group"][];
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <div className="pop al-pop" role="dialog" aria-label="Choose airlines" ref={ref} style={style}>
      <input className="q" autoFocus placeholder="Search airlines" aria-label="Search airlines" value={q} onChange={(e) => setQ(e.target.value)} />
      <button type="button" className={`al-all${value.length === 0 ? " on" : ""}`} aria-pressed={value.length === 0} onClick={() => onChange([])}>
        <span className="box">{value.length === 0 ? "✓" : ""}</span> All airlines <small>best fares from every airline on the route</small>
      </button>
      <div className="ap-list">
        {groups.map((g) => {
          const items = AIRLINE_CHOICES.filter((a) => a.group === g && (!s || a.name.toLowerCase().includes(s) || a.match.some((m) => m.includes(s))));
          if (!items.length) return null;
          return (
            <div key={g}>
              <div className="al-group">{g === "Nigerian" ? "Nigerian airlines" : "International airlines"}</div>
              {items.map((a) => {
                const on = value.includes(a.id);
                return (
                  <button type="button" role="checkbox" aria-checked={on} key={a.id} className={`al-item${on ? " on" : ""}`} onClick={() => toggle(a.id)}>
                    <span className="box">{on ? "✓" : ""}</span>{a.name}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      <button type="button" className="done" onClick={onClose}>{value.length ? `Search ${value.length} airline${value.length > 1 ? "s" : ""}` : "Search all airlines"}</button>
    </div>
  );
}
