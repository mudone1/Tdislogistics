"use client";
import { useEffect, useRef, useState } from "react";
import { airport, cityOf, isInternationalRoute, POPULAR_AIRPORTS, POPULAR_INTERNATIONAL } from "@/flights/lib/airports";
import { airlineChoice } from "@/flights/lib/airlines";
import { addDays, dayOfWeek, formatLongDate, formatShortDate, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import { paxSummary } from "@/flights/features/search/format";
import {
  fieldValue, MAX_LEGS, nextLegOrigin, validateRequest, withField,
  type RequiredField, type SearchRequest, type TripType,
} from "@/flights/features/search/model";
import { interpret } from "@/flights/features/search/nl/parseNaturalLanguage";
import { AirlinePicker, AirportPicker, CabinPicker, PassengerPicker } from "./Popovers";
import { cabinLabel } from "@/flights/features/search/model";
import { FlightLine, PersonIcon, SearchIcon, SparkIcon, SwapIcon } from "./Icons";

/** Small line icons for the trip-type tabs. */
function TripIcon({ type }: { type: TripType }) {
  const d = type === "ONE_WAY" ? "M4 12h14m-4-4 4 4-4 4" : type === "ROUND_TRIP" ? "M4 9h14m-4-4 4 4-4 4M20 15H6m4 4-4-4 4-4" : "M5 6h6l3 6h5M5 18h6l3-6m3-3 3 3-3 3";
  return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
const TRIP_LABEL: Record<TripType, string> = { ONE_WAY: "One-way", ROUND_TRIP: "Round trip", MULTI_CITY: "Multi-city" };

function fieldLabel(f: RequiredField): string {
  const m = /^next(Dest|Date)(\d+)$/.exec(f);
  if (m) return m[1] === "Dest" ? `where flight ${Number(m[2]) + 2} goes` : `a date for flight ${Number(m[2]) + 2}`;
  return { origin: "where you're flying from", destination: "your destination", departDate: "a departure date", returnDate: "a return date" }[f as "origin"];
}

type PopKind = "origin" | "destination" | "pax" | "cabin" | "airlines" | `nextDest${number}`;
type Pop = { kind: PopKind; style: React.CSSProperties } | null;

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

  const apply = (next: SearchRequest, flashKeys: string[] = []) => {
    if (next.tripType !== "ROUND_TRIP") next = { ...next, returnDate: null };
    if (next.returnDate && next.departDate && next.returnDate < next.departDate) next = { ...next, returnDate: next.departDate };
    onChange(next);
    setNeed((n) => n.filter((k) => !fieldValue(next, k)));
    setError("");
    if (flashKeys.length) setFlash((f) => ({ keys: flashKeys, n: f.n + 1 }));
    return next;
  };
  const update = (patch: Partial<SearchRequest>, flashKeys: string[] = []) => apply({ ...r, ...patch }, flashKeys);

  const setTripType = (t: TripType) => {
    const plus = (days: number, from = r.departDate) => (from ? toISODate(addDays(fromISODate(from), days)) : null);
    if (t === "ROUND_TRIP") update({ tripType: t, returnDate: r.returnDate ?? plus(3) }, ["returnDate"]);
    else if (t === "MULTI_CITY") update({ tripType: t, nextLegs: r.nextLegs.length ? r.nextLegs : [{ destination: null, date: plus(3) }] }, ["nextDest0"]);
    else update({ tripType: t });
  };

  const openPop = (kind: PopKind, anchor: HTMLElement) => {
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
      setError(v.errors[0] ?? `Please choose ${v.missing.map(fieldLabel).join(" and ")}.`);
      return;
    }
    setNeed([]); setError(""); setAsk([]);
    onSearch(req);
  };

  // --- natural language ---
  const runNL = (text: string) => {
    if (!text.trim()) return;
    const res = interpret(text, r, today);
    const flashKeys = res.changed.flatMap((k) => (k === "nextLegs" ? res.request.nextLegs.map((_, i) => `nextDest${i}`) : [k as string]));
    const next = apply(res.request, flashKeys);
    const p = res.parsed;
    const chips: string[] = [];
    if (p.tripType === "MULTI_CITY") chips.push("Multi-city");
    if (p.origin) chips.push(`From ${cityOf(p.origin)}`);
    if (p.destination) chips.push(`To ${cityOf(p.destination)}`);
    if (p.departDate) chips.push(formatLongDate(p.departDate));
    for (const l of p.nextLegs ?? []) chips.push(`Then ${cityOf(l.destination)}${l.date ? ` · ${formatShortDate(l.date)}` : ""}`);
    if (p.returnDate) chips.push(`Return ${formatShortDate(p.returnDate)}`);
    if (p.tripType && p.tripType !== "MULTI_CITY") chips.push(TRIP_LABEL[p.tripType]);
    if (p.passengers) chips.push(paxSummary(p.passengers));
    if (p.airlines) chips.push(`Only ${p.airlines.map((id) => airlineChoice(id)?.name ?? id).join(", ")}`);
    setUnderstood(chips);
    if (p.unknownPlace) setError(`We don't fly to ${p.unknownPlace[0]!.toUpperCase() + p.unknownPlace.slice(1)} yet. Please choose another airport.`);
    setAsk(res.ask);
    setNeed(res.ask);
    if (res.ask.length === 0) submit(next);
  };

  const answer = (k: RequiredField, v: string) => {
    const next = apply(withField(r, k, v), [k]);
    const rest = ask.filter((x) => x !== k && !(x !== "departDate" && fieldValue(next, x)));
    // departDate stays asked only until answered
    setAsk(rest);
    setNeed(rest);
    if (rest.length === 0) submit(next);
  };
  const setField = (k: RequiredField, v: string | null) => (ask.includes(k) && v ? answer(k, v) : apply(withField(r, k, v), [k]));

  /** The date the given date field can't be before. */
  const minDateFor = (k: RequiredField): string => {
    const m = /^nextDate(\d+)$/.exec(k);
    if (m) { const i = Number(m[1]); return (i === 0 ? r.departDate : r.nextLegs[i - 1]?.date) ?? toISODate(today); }
    return k === "returnDate" && r.departDate ? r.departDate : toISODate(today);
  };
  const dateOptions = (k: RequiredField) => {
    const min = minDateFor(k);
    const base = k === "departDate" ? today : addDays(fromISODate(min), 1);
    return [0, 1, 2, 3, 4, 5].map((i) => toISODate(addDays(base, i)));
  };
  const dateLabel = (d: string) => (d === toISODate(today) ? "Today" : d === toISODate(addDays(today, 1)) ? "Tomorrow" : `${formatShortDate(d)} · ${dayOfWeek(d)}`);

  const dateRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const showPicker = (k: string) => { const el = dateRefs.current[k]; try { el?.showPicker(); } catch { el?.focus(); } };
  const rt = r.tripType === "ROUND_TRIP";
  const multi = r.tripType === "MULTI_CITY";
  const o = airport(r.origin), d = airport(r.destination);
  const international = r.origin && r.destination ? isInternationalRoute(r.origin, r.destination) : null;
  const pickedAirlines = r.airlines.map((id) => airlineChoice(id)?.name ?? id);

  const dateField = (k: RequiredField, label: string, extraCls = "", ariaLabel = label) => {
    const v = fieldValue(r, k);
    return (
      <div className={cls(`field${extraCls}`, k)} onClick={() => showPicker(k)}>
        <small>{label}</small>
        <div className="val">{v ? <>{formatShortDate(v)}<span className="dow">{dayOfWeek(v)}</span></> : "Pick date"}</div>
        <input ref={(el) => { dateRefs.current[k] = el; }} type="date" aria-label={ariaLabel} min={minDateFor(k)} value={v ?? ""}
          onChange={(e) => setField(k, e.target.value || null)} />
      </div>
    );
  };

  return (
    <form ref={cardRef} className="search-card" style={{ position: "relative" }} autoComplete="off" noValidate onSubmit={(e) => { e.preventDefault(); submit(r); }}>
      <div className="trip-tabs" role="radiogroup" aria-label="Trip type">
        {(["ONE_WAY", "ROUND_TRIP", "MULTI_CITY"] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={r.tripType === t} className={r.tripType === t ? "on" : ""} onClick={() => setTripType(t)}>
            <TripIcon type={t} />
            {TRIP_LABEL[t]}
          </button>
        ))}
      </div>

      {multi && <div className="leg-title">Flight 1</div>}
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

      <div className={`dates${multi ? " one" : ""}`}>
        {dateField("departDate", multi ? "Flight 1 date" : "Departure", "", multi ? "Flight 1 date" : "Departure date")}
        {!multi && (rt ? dateField("returnDate", "Return", "", "Return date") : (
          <div className="field disabled" onClick={() => setTripType("ROUND_TRIP")}>
            <small>Return</small>
            <div className="val">Add return</div>
          </div>
        ))}
      </div>

      {multi && r.nextLegs.map((l, i) => {
        const from = airport(nextLegOrigin(r, i)), to = airport(l.destination);
        const destKey: RequiredField = `nextDest${i}`;
        return (
          <div className="mc-leg" key={i}>
            <div className="leg-title">
              Flight {i + 2}
              {r.nextLegs.length > 1 || i > 0 ? (
                <button type="button" className="mc-x" aria-label={`Remove flight ${i + 2}`}
                  onClick={() => update({ nextLegs: r.nextLegs.filter((_, j) => j !== i) })}>Remove</button>
              ) : null}
            </div>
            <div className="mc-row">
              <div className="mc-from"><small>From</small><b>{from?.code ?? "---"}</b><span>{from?.city ?? "previous flight"}</span></div>
              <button type="button" className={cls("mc-to", destKey)} aria-label={`Flight ${i + 2} destination: ${to?.city ?? "not chosen"}`} onClick={(e) => openPop(destKey, e.currentTarget)}>
                <small>To</small><b className={to ? "" : "empty"}>{to?.code ?? "---"}</b><span>{to?.city ?? "Choose destination"}</span>
              </button>
              {dateField(`nextDate${i}`, "Date", " mc-date", `Flight ${i + 2} date`)}
            </div>
          </div>
        );
      })}
      {multi && r.nextLegs.length + 1 < MAX_LEGS && (
        <button type="button" className="mc-add" onClick={() => {
          const last = r.nextLegs.at(-1)?.date ?? r.departDate;
          update({ nextLegs: [...r.nextLegs, { destination: null, date: last ? toISODate(addDays(fromISODate(last), 3)) : null }] }, [`nextDest${r.nextLegs.length}`]);
        }}>+ Add another flight</button>
      )}

      <div className="opts-row">
        <button type="button" className={cls("pax-btn", "passengers")} aria-haspopup="dialog" onClick={(e) => openPop("pax", e.currentTarget)}>
          <small>Passengers</small>
          <span><PersonIcon /> <b>{paxSummary(r.passengers)}</b></span>
        </button>
        <button type="button" className={cls("cab-btn", "cabin")} aria-haspopup="dialog" onClick={(e) => openPop("cabin", e.currentTarget)}>
          <small>Cabin</small>
          <span>{cabinLabel(r.cabin)}</span>
        </button>
        <button type="button" className={cls("al-btn", "airlines")} aria-haspopup="dialog" onClick={(e) => openPop("airlines", e.currentTarget)}>
          <small>Airlines</small>
          <span>{pickedAirlines.length ? pickedAirlines.join(", ") : "All airlines"}</span>
          {pickedAirlines.length > 0 && <span className="al-clear" role="button" aria-label="Clear chosen airlines" onClick={(e) => { e.stopPropagation(); update({ airlines: [] }, ["airlines"]); }}>✕</span>}
        </button>
      </div>

      <button type="submit" className="search-go"><SearchIcon /> Search flights</button>
      <div className="form-err" role="alert">{error}</div>

      <div className="nl">
        <label htmlFor="nlInput"><SparkIcon /> Or type your trip</label>
        <div className="nl-box">
          <input id="nlInput" placeholder="e.g. Lagos to Abuja next Friday" value={nlText}
            onChange={(e) => setNlText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); runNL(nlText); } }} />
          <button type="button" onClick={() => runNL(nlText)}>Fill in</button>
        </div>
        <div className="nl-out" aria-live="polite">
          {understood && (understood.length
            ? <><span className="muted">Understood:</span>{understood.map((c) => <span className="chip" key={c}>✓ {c}</span>)}</>
            : <span className="chip ask">We couldn&apos;t find a route in that. Try “Abuja to Lagos tomorrow”.</span>)}
        </div>
        {ask.length > 0 && <Clarify field={ask[0]!} request={r} dateOptions={dateOptions} dateLabel={dateLabel} onAnswer={answer}
          onOther={(k, el) => (/^(origin|destination|nextDest\d+)$/.test(k) ? openPop(k as PopKind, el) : showPicker(k))} />}
      </div>

      {pop?.kind === "pax" && <PassengerPicker value={r.passengers} style={pop.style} onClose={() => setPop(null)} onChange={(p) => update({ passengers: p }, [])} />}
      {pop?.kind === "cabin" && <CabinPicker value={r.cabin ?? null} style={pop.style} onClose={() => setPop(null)} onChange={(c) => update({ cabin: c }, [])} />}
      {pop?.kind === "airlines" && (
        <AirlinePicker value={r.airlines} international={international} style={pop.style} onClose={() => setPop(null)} onChange={(ids) => update({ airlines: ids }, [])} />
      )}
      {pop && pop.kind !== "pax" && pop.kind !== "cabin" && pop.kind !== "airlines" && (
        <AirportPicker style={pop.style}
          // Every airport is listed on both sides (TDIS, 2026-12-17: Lagos was
          // missing from "From" while it was the destination). Picking the
          // other side's airport swaps the two.
          exclude={pop.kind === "origin" || pop.kind === "destination" ? null : nextLegOrigin(r, Number(pop.kind.slice(8)))}
          onClose={() => setPop(null)}
          onPick={(code) => {
            const kind = pop.kind as RequiredField;
            setPop(null);
            const other = kind === "origin" ? "destination" : kind === "destination" ? "origin" : null;
            if (other && r[other] === code) {
              apply(withField(withField(r, kind, code), other, (kind === "origin" ? r.origin : r.destination) ?? null), [kind, other]);
              return;
            }
            if (ask.includes(kind)) answer(kind, code); else apply(withField(r, kind, code), [kind]);
          }} />
      )}
    </form>
  );
}

function Clarify({ field, request, dateOptions, dateLabel, onAnswer, onOther }: {
  field: RequiredField; request: SearchRequest;
  dateOptions: (k: RequiredField) => string[]; dateLabel: (d: string) => string;
  onAnswer: (k: RequiredField, v: string) => void; onOther: (k: RequiredField, el: HTMLElement) => void;
}) {
  const next = /^next(Dest|Date)(\d+)$/.exec(field);
  const isPlace = field === "origin" || field === "destination" || next?.[1] === "Dest";
  const n = next ? Number(next[2]) : 0;
  const from = next ? nextLegOrigin(request, n) : null;
  const question = next
    ? next[1] === "Dest" ? `Where does flight ${n + 2} go${from ? ` from ${cityOf(from)}` : ""}?` : `What day is flight ${n + 2}${from && request.nextLegs[n]?.destination ? `, ${cityOf(from)} to ${cityOf(request.nextLegs[n]!.destination!)}` : ""}?`
    : { origin: "Which city are you flying from?", destination: "Where would you like to fly to?", departDate: "What day would you like to travel?", returnDate: "When are you coming back?" }[field as "origin"];
  const near = request.origin && request.destination && isInternationalRoute(request.origin, request.destination) ? POPULAR_INTERNATIONAL : POPULAR_AIRPORTS;
  const options = isPlace
    ? near.filter((c) => c !== request.origin && c !== request.destination && c !== from).map((c) => ({ v: c, label: cityOf(c) }))
    : dateOptions(field).map((dd) => ({ v: dd, label: dateLabel(dd) }));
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
