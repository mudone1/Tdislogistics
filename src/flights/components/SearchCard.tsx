"use client";
import { useEffect, useRef, useState } from "react";
import { airport, POPULAR_AIRPORTS } from "@/flights/lib/airports";
import { addDays, dayOfWeek, formatLongDate, formatShortDate, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import { paxSummary } from "@/flights/features/search/format";
import { validateRequest, type RequiredField, type SearchRequest } from "@/flights/features/search/model";
import { interpret } from "@/flights/features/search/nl/parseNaturalLanguage";
import { AirportPicker, PassengerPicker } from "./Popovers";
import { FlightLine, PersonIcon, SearchIcon, SparkIcon, SwapIcon } from "./Icons";

const EXAMPLES = [
  "Abuja to Lagos tomorrow",
  "Lagos to Abuja on the 15th of January and return on the 20th",
  "Find me a flight from Abuja to Port Harcourt next Friday",
  "One-way flight from Kano to Lagos for two adults",
];
const FIELD_LABEL: Record<RequiredField, string> = {
  origin: "where you're flying from", destination: "your destination", departDate: "a departure date", returnDate: "a return date",
};

type Pop = { kind: "origin" | "destination" | "pax"; style: React.CSSProperties } | null;

export function SearchCard({ request, onChange, onSearch }: {
  request: SearchRequest;
  onChange: (r: SearchRequest) => void;
  onSearch: (r: SearchRequest) => void;
}) {
  const cardRef = useRef<HTMLFormElement>(null);
  const [pop, setPop] = useState<Pop>(null);
  const [flash, setFlash] = useState<{ keys: string[]; n: number }>({ keys: [], n: 0 });
  const [need, setNeed] = useState<RequiredField[]>([]);
  const [error, setError] = useState("");
  const [nlText, setNlText] = useState("");
  const [understood, setUnderstood] = useState<string[] | null>(null);
  const [ask, setAsk] = useState<RequiredField[]>([]);
  const today = startOfToday();
  const r = request;

  useEffect(() => { if (flash.keys.length) { const t = setTimeout(() => setFlash({ keys: [], n: flash.n }), 1100); return () => clearTimeout(t); } }, [flash]);

  const update = (patch: Partial<SearchRequest>, flashKeys: string[] = []) => {
    const next = { ...r, ...patch };
    if (next.tripType === "ONE_WAY") next.returnDate = null;
    if (next.returnDate && next.departDate && next.returnDate < next.departDate) next.returnDate = next.departDate;
    onChange(next);
    setNeed((n) => n.filter((k) => !next[k]));
    setError("");
    if (flashKeys.length) setFlash((f) => ({ keys: flashKeys, n: f.n + 1 }));
    return next;
  };

  const openPop = (kind: "origin" | "destination" | "pax", anchor: HTMLElement) => {
    if (pop?.kind === kind) { setPop(null); return; }
    const card = cardRef.current!.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 40);
    let left = a.left - card.left;
    left = Math.max(-card.left + 16, Math.min(left, window.innerWidth - card.left - width - 16));
    setPop({ kind, style: { top: a.bottom - card.top + 8, left, width } });
  };

  const cls = (base: string, key: string) =>
    `${base}${flash.keys.includes(key) ? " flash" : ""}${need.includes(key as RequiredField) ? " need" : ""}`;

  const submit = (req: SearchRequest) => {
    setPop(null);
    const v = validateRequest(req, today);
    if (!v.ok) {
      setNeed(v.missing);
      setError(v.errors[0] ?? `Please choose ${v.missing.map((m) => FIELD_LABEL[m]).join(" and ")}.`);
      return;
    }
    setNeed([]); setError(""); setAsk([]);
    onSearch(req);
  };

  // --- natural language ---
  const runNL = (text: string) => {
    if (!text.trim()) return;
    const res = interpret(text, r, today);
    const next = update(res.request, res.changed as string[]);
    const p = res.parsed;
    const chips: string[] = [];
    if (p.origin) chips.push(`From ${airport(p.origin)!.city}`);
    if (p.destination) chips.push(`To ${airport(p.destination)!.city}`);
    if (p.departDate) chips.push(formatLongDate(p.departDate));
    if (p.returnDate) chips.push(`Return ${formatShortDate(p.returnDate)}`);
    if (p.tripType) chips.push(p.tripType === "ONE_WAY" ? "One-way" : "Round trip");
    if (p.passengers) chips.push(paxSummary(p.passengers));
    setUnderstood(chips);
    if (p.unknownPlace) setError(`We don't fly to ${p.unknownPlace[0]!.toUpperCase() + p.unknownPlace.slice(1)} yet. Please choose another airport.`);
    setAsk(res.ask);
    setNeed(res.ask);
    if (res.ask.length === 0) submit(next);
  };

  const answer = (k: RequiredField, v: string) => {
    const next = update({ [k]: v } as Partial<SearchRequest>, [k]);
    const rest = ask.filter((x) => x !== k && !(x !== "departDate" && next[x]));
    // departDate stays asked only until answered
    setAsk(rest);
    setNeed(rest);
    if (rest.length === 0) submit(next);
  };

  const dateOptions = (k: "departDate" | "returnDate") => {
    const base = k === "returnDate" && r.departDate ? addDays(fromISODate(r.departDate), 1) : today;
    return [0, 1, 2, 3, 4, 5].map((i) => toISODate(addDays(base, i)));
  };
  const dateLabel = (d: string) => (d === toISODate(today) ? "Today" : d === toISODate(addDays(today, 1)) ? "Tomorrow" : `${formatShortDate(d)} · ${dayOfWeek(d)}`);

  const departRef = useRef<HTMLInputElement>(null);
  const returnRef = useRef<HTMLInputElement>(null);
  const showPicker = (el: HTMLInputElement | null) => { try { el?.showPicker(); } catch { el?.focus(); } };
  const rt = r.tripType === "ROUND_TRIP";
  const o = airport(r.origin), d = airport(r.destination);

  return (
    <form ref={cardRef} className="search-card" style={{ position: "relative" }} autoComplete="off" noValidate onSubmit={(e) => { e.preventDefault(); submit(r); }}>
      <div className="row-top">
        <div className="seg" role="radiogroup" aria-label="Trip type">
          {(["ONE_WAY", "ROUND_TRIP"] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={r.tripType === t} className={r.tripType === t ? "on" : ""}
              onClick={() => update({ tripType: t, returnDate: t === "ROUND_TRIP" ? r.returnDate ?? (r.departDate ? toISODate(addDays(fromISODate(r.departDate), 3)) : null) : null }, t === "ROUND_TRIP" ? ["returnDate"] : [])}>
              {t === "ONE_WAY" ? "One-way" : "Round trip"}
            </button>
          ))}
        </div>
        <button type="button" className={cls("pax-btn", "passengers")} aria-haspopup="dialog" onClick={(e) => openPop("pax", e.currentTarget)}>
          <PersonIcon /> <b>{paxSummary(r.passengers)}</b>
        </button>
      </div>

      <div className="route">
        <button type="button" className={cls("ap from", "origin")} aria-label={`Departure airport: ${o?.city ?? "not chosen"}`} onClick={(e) => openPop("origin", e.currentTarget)}>
          <small>From</small>
          <span className={`code${o ? "" : " empty"}`}>{o?.code ?? "---"}</span>
          <span className="city">{o?.city ?? "Choose departure"}</span>
        </button>
        <div className="mid">
          <FlightLine />
          <button type="button" className="swap" aria-label="Swap airports" onClick={() => update({ origin: r.destination, destination: r.origin }, ["origin", "destination"])}>
            <SwapIcon />
          </button>
        </div>
        <button type="button" className={cls("ap to", "destination")} aria-label={`Destination airport: ${d?.city ?? "not chosen"}`} onClick={(e) => openPop("destination", e.currentTarget)}>
          <small>To</small>
          <span className={`code${d ? "" : " empty"}`}>{d?.code ?? "---"}</span>
          <span className="city">{d?.city ?? "Choose destination"}</span>
        </button>
      </div>

      <div className="dates">
        <div className={cls("field", "departDate")} onClick={() => showPicker(departRef.current)}>
          <small>Departure</small>
          <div className="val">{r.departDate ? <>{formatShortDate(r.departDate)}<span className="dow">{dayOfWeek(r.departDate)}</span></> : "Pick date"}</div>
          <input ref={departRef} type="date" aria-label="Departure date" min={toISODate(today)} value={r.departDate ?? ""}
            onChange={(e) => (ask.includes("departDate") && e.target.value ? answer("departDate", e.target.value) : update({ departDate: e.target.value || null }, ["departDate"]))} />
        </div>
        <div className={cls(`field${rt ? "" : " disabled"}`, "returnDate")}
          onClick={() => { if (!rt) update({ tripType: "ROUND_TRIP", returnDate: r.departDate ? toISODate(addDays(fromISODate(r.departDate), 3)) : null }, ["tripType", "returnDate"]); else showPicker(returnRef.current); }}>
          <small>Return</small>
          <div className="val">{rt ? (r.returnDate ? <>{formatShortDate(r.returnDate)}<span className="dow">{dayOfWeek(r.returnDate)}</span></> : "Pick date") : "Add return"}</div>
          {rt && <input ref={returnRef} type="date" aria-label="Return date" min={r.departDate ?? toISODate(today)} value={r.returnDate ?? ""}
            onChange={(e) => (ask.includes("returnDate") && e.target.value ? answer("returnDate", e.target.value) : update({ returnDate: e.target.value || null }, ["returnDate"]))} />}
        </div>
      </div>

      <button type="submit" className="search-go"><SearchIcon /> Search flights</button>
      <div className="form-err" role="alert">{error}</div>

      <div className="nl">
        <label htmlFor="nlInput"><SparkIcon /> Or just tell us where you&apos;re going</label>
        <div className="nl-box">
          <input id="nlInput" placeholder="e.g. Lagos to Abuja next Friday for two adults" value={nlText}
            onChange={(e) => setNlText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); runNL(nlText); } }} />
          <button type="button" onClick={() => runNL(nlText)}>Fill in</button>
        </div>
        <div className="nl-ex">
          {EXAMPLES.map((ex) => <button type="button" key={ex} onClick={() => { setNlText(ex); runNL(ex); }}>{ex}</button>)}
        </div>
        <div className="nl-out" aria-live="polite">
          {understood && (understood.length
            ? <><span className="muted">Understood:</span>{understood.map((c) => <span className="chip" key={c}>✓ {c}</span>)}</>
            : <span className="chip ask">We couldn&apos;t find a route in that. Try “Abuja to Lagos tomorrow”.</span>)}
        </div>
        {ask.length > 0 && <Clarify field={ask[0]!} request={r} dateOptions={dateOptions} dateLabel={dateLabel} onAnswer={answer}
          onOther={(k, el) => (k === "origin" || k === "destination" ? openPop(k, el) : showPicker(k === "departDate" ? departRef.current : returnRef.current))} />}
      </div>

      {pop?.kind === "pax" && <PassengerPicker value={r.passengers} style={pop.style} onClose={() => setPop(null)} onChange={(p) => update({ passengers: p }, [])} />}
      {(pop?.kind === "origin" || pop?.kind === "destination") && (
        <AirportPicker style={pop.style} exclude={pop.kind === "origin" ? r.destination : r.origin} onClose={() => setPop(null)}
          onPick={(code) => {
            const kind = pop.kind as "origin" | "destination";
            setPop(null);
            if (ask.includes(kind)) answer(kind, code); else update({ [kind]: code }, [kind]);
          }} />
      )}
    </form>
  );
}

function Clarify({ field, request, dateOptions, dateLabel, onAnswer, onOther }: {
  field: RequiredField; request: SearchRequest;
  dateOptions: (k: "departDate" | "returnDate") => string[]; dateLabel: (d: string) => string;
  onAnswer: (k: RequiredField, v: string) => void; onOther: (k: RequiredField, el: HTMLElement) => void;
}) {
  const isPlace = field === "origin" || field === "destination";
  const question = { origin: "Which city are you flying from?", destination: "Where would you like to fly to?", departDate: "What day would you like to travel?", returnDate: "When are you coming back?" }[field];
  const options = isPlace
    ? POPULAR_AIRPORTS.filter((c) => c !== request.origin && c !== request.destination).map((c) => ({ v: c, label: airport(c)!.city }))
    : dateOptions(field as "departDate" | "returnDate").map((dd) => ({ v: dd, label: dateLabel(dd) }));
  return (
    <div className="clarify" role="group" aria-label={question}>
      <b>{question}</b>
      <div className="opts">
        {options.map((o) => <button type="button" key={o.v} onClick={() => onAnswer(field, o.v)}>{o.label}</button>)}
        <button type="button" onClick={(e) => onOther(field, e.currentTarget)}>{isPlace ? "Other…" : "Pick a date…"}</button>
      </div>
    </div>
  );
}
