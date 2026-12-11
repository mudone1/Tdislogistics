"use client";
import { useEffect, useRef } from "react";
import { airlineChoice, airlineLogo, AIRLINE_NAMES, airlineInitials, offerMatchesChoice } from "@/flights/lib/airlines";
import { cityOf, isInternationalRoute } from "@/flights/lib/airports";
import { addDays, DOW, formatDuration, formatLongDate, formatShortDate, fromISODate, MON, startOfToday, toISODate } from "@/flights/lib/dates";
import { formatNaira } from "@/flights/lib/money";
import { sortOffers, type Cabin, type FlightOffer, type LegKey, type SortKey } from "@/flights/features/results/model";

// Cabin filter: shown in this order, with a friendlier name for "Premium Eco".
const CABIN_ORDER: Cabin[] = ["Economy", "Premium Eco", "Business"];
const CABIN_LABEL: Record<Cabin, string> = { Economy: "Economy", "Premium Eco": "Premium Economy", Business: "Business" };
import { paxSummary } from "@/flights/features/search/format";
import { journeyCities, totalPassengers } from "@/flights/features/search/model";
import { priceTrip } from "@/flights/features/quote/pricing";
import type { LegState, SearchState } from "@/flights/features/search/useFlightSearch";
import { FlightLine } from "./Icons";

const INTERNATIONAL_KEYS = ["GOOGLEFLIGHTS", "TRAVELATAL"];

/** For each airline the customer chose: why it shows no fares on this leg (nothing = it has fares, or is still being checked). */
export function chosenAirlineNotices(airlines: string[], L: LegState): { id: string; text: string; wait: boolean }[] {
  const international = isInternationalRoute(L.origin, L.destination);
  const route = `${cityOf(L.origin)} to ${cityOf(L.destination)} on ${formatShortDate(L.date)}`;
  return airlines.flatMap((id): { id: string; text: string; wait: boolean }[] => {
    const c = airlineChoice(id);
    if (!c) return [];
    if (L.offers.some((o) => offerMatchesChoice(o, c)) || L.onRequest.some((a) => a.airlineKey === c.id)) return [];
    const keys = L.searched.filter((k) => k === c.key || (international && INTERNATIONAL_KEYS.includes(k)));
    if (keys.some((k) => L.pending.includes(k))) return [{ id, text: `Checking ${c.name}…`, wait: true }];
    if (!L.done && keys.length === 0 && L.searched.length === 0) return [{ id, text: `Checking ${c.name}…`, wait: true }];
    if (keys.length && keys.every((k) => L.failed.includes(k))) return [{ id, text: `We couldn't reach ${c.name} for ${route} just now. Try searching again.`, wait: false }];
    return [{ id, text: `No ${c.name} flights available for ${route}.`, wait: false }];
  });
}

export function Results(props: {
  search: SearchState;
  leg: LegKey;
  onLeg: (l: LegKey) => void;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  airlineFilter: string | null;
  onFilter: (a: string | null) => void;
  cabinFilter: Cabin | null;
  onCabin: (c: Cabin | null) => void;
  selected: (FlightOffer | undefined)[];
  onSelect: (o: FlightOffer) => void;
  onShiftDate: (days: number) => void;
  onRetry: () => void;
  onSearchAllAirlines: () => void;
  onEdit: () => void;
  onComparison: () => void;
}) {
  const { search, leg } = props;
  const req = search.request;
  const L = search.legs[leg];
  const legDate = L?.date;
  // On narrow screens the strip scrolls: keep the chosen date in the middle.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stripRef.current, on = el?.querySelector<HTMLElement>("button.on");
    if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [legDate, leg]);
  if (!L) return null;
  const all = L.offers;
  const shown = sortOffers(all.filter((o) => (!props.airlineFilter || o.airline === props.airlineFilter) && (!props.cabinFilter || o.cabin === props.cabinFilter)), props.sort);
  const cheapest = all.length ? Math.min(...all.map((o) => o.fare)) : null;
  const airlines = [...new Set(all.map((o) => o.airline))];
  const cabins = CABIN_ORDER.filter((c) => all.some((o) => o.cabin === c));
  const base = fromISODate(L.date);
  const today = startOfToday();
  const strip = [-3, -2, -1, 0, 1, 2, 3].map((i) => addDays(base, i)).filter((d) => d >= today);
  const anyDone = search.legs.some((l) => l.offers.length > 0 || l.done);
  const multiLeg = search.legs.length > 1;
  const chosenNames = req.airlines.map((id) => airlineChoice(id)?.name ?? id);
  const notices = chosenAirlineNotices(req.airlines, L);
  const legSelections = search.legs.map((_, i) => props.selected[i]);
  const allChosen = legSelections.every(Boolean);
  const journeyTotal = allChosen ? priceTrip(search.legs.map((l, i) => ({ label: l.label, offer: legSelections[i]! })), req.passengers) : null;

  return (
    <>
      <div className="res-head">
        <div>
          <h2 className="res-title">Search results</h2>
          <div className="res-sub">
            {L.done ? `We found ${all.length} flight${all.length === 1 ? "" : "s"}` : "Searching airlines…"}
            {" · "}{formatLongDate(L.date)} · {paxSummary(req.passengers)}
          </div>
        </div>
        <div className="seg sort-pills" role="radiogroup" aria-label="Sort">
          {(["cheapest", "earliest", "fastest"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={props.sort === s} className={props.sort === s ? "on" : ""} onClick={() => props.onSort(s)}>
              {s[0]!.toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="res-route">
        <span>{cityOf(L.origin)}</span><span className="arr" aria-hidden="true">→</span><span>{cityOf(L.destination)}</span>
        {multiLeg && <small>{L.label} of {search.legs.length} · {journeyCities(req)}</small>}
        <div className="res-actions">
          {search.source === "mock" && <span className="src-badge" title="Local development: these are not real fares">Sample fares</span>}
          <button type="button" className="ghost-btn" disabled={!anyDone} onClick={props.onComparison}>⬇ Download all options</button>
          <button type="button" className="ghost-btn" onClick={props.onEdit}>Edit search</button>
        </div>
      </div>

      {search.error && <div className="err-box" role="alert">{search.error} <button type="button" className="ghost-btn" onClick={props.onRetry}>Try again</button></div>}

      {chosenNames.length > 0 && (
        <div className="picked">
          <span className="muted">Showing only:</span>
          {chosenNames.map((n) => <span className="chip" key={n}>{n}</span>)}
          <button type="button" className="ghost-btn" onClick={props.onSearchAllAirlines}>Search all airlines</button>
        </div>
      )}

      {multiLeg && (
        <div className="legtabs" role="tablist" aria-label="Flights in this journey">
          {search.legs.map((l, i) => (
            <button key={i} type="button" role="tab" aria-selected={leg === i} className={leg === i ? "on" : ""} onClick={() => props.onLeg(i)}>
              <small>{i + 1} · {l.label} · {formatShortDate(l.date)}</small>
              <b>{l.origin} → {l.destination}</b> {props.selected[i] && <span className="tick">✓ {formatNaira(props.selected[i]!.fare)}</span>}
            </button>
          ))}
        </div>
      )}

      <div className="datestrip" aria-label="Nearby dates" ref={stripRef}>
        {strip.map((d) => {
          const diff = Math.round((d.getTime() - base.getTime()) / 864e5);
          return (
            <button key={toISODate(d)} type="button" className={diff === 0 ? "on" : ""} aria-current={diff === 0 ? "date" : undefined} onClick={() => diff && props.onShiftDate(diff)}>
              <small>{DOW[d.getDay()]}</small><b>{d.getDate()}</b><small>{MON[d.getMonth()]}</small>
            </button>
          );
        })}
      </div>

      {(airlines.length > 1 || cabins.length > 1) && (
        <div className="toolbar">
          {cabins.length > 1 && (
            <div className="filters cabin-filters" role="radiogroup" aria-label="Cabin">
              <button type="button" role="radio" aria-checked={!props.cabinFilter} className={!props.cabinFilter ? "on" : ""} onClick={() => props.onCabin(null)}>All cabins</button>
              {cabins.map((c) => <button type="button" role="radio" aria-checked={props.cabinFilter === c} key={c} className={props.cabinFilter === c ? "on" : ""} onClick={() => props.onCabin(c)}>{CABIN_LABEL[c]}</button>)}
            </div>
          )}
          {airlines.length > 1 && (
            <div className="filters">
              <button type="button" className={!props.airlineFilter ? "on" : ""} onClick={() => props.onFilter(null)}>All airlines</button>
              {airlines.map((a) => <button type="button" key={a} className={props.airlineFilter === a ? "on" : ""} onClick={() => props.onFilter(a)}>{a}</button>)}
            </div>
          )}
        </div>
      )}

      <div className="progress" aria-live="polite">
        {L.pending.length > 0
          ? <><span className="dot" />Checking {L.pending.length} more airline{L.pending.length > 1 ? "s" : ""}: {L.pending.map((k) => AIRLINE_NAMES[k] ?? k).join(", ")}</>
          : L.done ? <>✓ {shown.length} flight{shown.length === 1 ? "" : "s"} with live fares</> : <><span className="dot" />Starting search…</>}
      </div>

      {notices.length > 0 && (
        <div className="al-status" aria-live="polite">
          {notices.map((n) => <div key={n.id} className={n.wait ? "wait" : ""}>{n.text}</div>)}
        </div>
      )}

      <div className="list" style={{ marginTop: 12 }}>
        {shown.map((o) => (
          <FlightCard key={o.id} offer={o} cheapest={o.fare === cheapest} selected={props.selected[leg]?.id === o.id} pax={req.passengers} onSelect={() => props.onSelect(o)} />
        ))}
        {L.pending.slice(0, 2).map((k) => (
          <div className="skel" key={k}><p><span className="dot" />Checking {AIRLINE_NAMES[k] ?? k}…</p></div>
        ))}
      </div>
      {L.done && shown.length === 0 && (
        <div className="noresults">
          {chosenNames.length
            ? <>None of the airlines you chose has bookable fares for this date. Try a nearby date above, or <button type="button" className="linkish" onClick={props.onSearchAllAirlines}>search all airlines</button>.</>
            : "No bookable fares found for this date. Try a nearby date above."}
        </div>
      )}

      {L.onRequest.length > 0 && (
        <>
          <h3 className="onreq-title">Also on this route · fare on request</h3>
          <div className="list">
            {L.onRequest.map((a) => (
              <div className="fcard onreq" key={a.airlineKey}>
                <div className="fc-row">
                  <div className="fc-al"><AirlineMark name={a.airline} /><div><div className="name">{a.airline}</div><div className="fno">Contact TDIS for a quote</div></div></div>
                  <div className="price"><b>On request</b></div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {L.failed.length > 0 && (
        <div className="fail" style={{ marginTop: 12 }}>
          Couldn&apos;t reach {L.failed.map((k) => AIRLINE_NAMES[k] ?? k).join(", ")} just now. Other results are unaffected.{" "}
          <button type="button" onClick={props.onRetry} style={{ background: "none" }}>Search again</button>
        </div>
      )}

      {multiLeg && (
        <div className="journey" aria-label="Your journey">
          {search.legs.map((l, i) => (
            <div className="jl" key={i}>
              <span>{l.label} · {l.origin} → {l.destination} · {formatShortDate(l.date)}</span>
              <span>{legSelections[i] ? `${legSelections[i]!.airline} ${legSelections[i]!.departure} · ${formatNaira(legSelections[i]!.fare)}` : <button type="button" className="linkish" onClick={() => props.onLeg(i)}>Choose a flight</button>}</span>
            </div>
          ))}
          <div className="jl tot">
            <span>Journey total · {paxSummary(req.passengers)}</span>
            <span>{journeyTotal ? `${formatNaira(journeyTotal.total)}${journeyTotal.onRequest.length ? " + on request" : ""}` : `${legSelections.filter(Boolean).length} of ${search.legs.length} flights chosen`}</span>
          </div>
        </div>
      )}
    </>
  );
}

function AirlineMark({ name }: { name: string }) {
  const logo = airlineLogo(name);
  return (
    <span className="al-logo">
      {logo ? <img src={logo} alt="" width={30} height={30} /> : <b style={{ color: "var(--navy)", fontSize: 13 }}>{airlineInitials(name)}</b>}
    </span>
  );
}

function FlightCard({ offer: f, cheapest, selected, pax, onSelect }: {
  offer: FlightOffer; cheapest: boolean; selected: boolean; pax: SearchState["request"]["passengers"]; onSelect: () => void;
}) {
  const many = totalPassengers(pax) > 1;
  const priced = many ? priceTrip([{ label: "Leg", offer: f }], pax) : null;
  const total = priced ? priced.total : f.fare;
  const stops = f.stops == null ? "" : f.stops === 0 ? "Direct" : `${f.stops} stop${f.stops > 1 ? "s" : ""}${f.via ? ` · ${f.via}` : ""}`;
  return (
    <button type="button" className={`fcard${selected ? " sel" : ""}`} aria-pressed={selected} onClick={onSelect}
      aria-label={`${f.airline} ${f.departure} to ${f.arrival ?? ""}, ${formatNaira(f.fare)} per adult`}>
      <div className="fc-row">
        <div className="fc-al">
          <AirlineMark name={f.airline} />
          <div><div className="name">{f.airline}</div><div className="fno">{[f.flightNumber, f.fareClass ?? f.cabin].filter(Boolean).join(" · ")}</div></div>
        </div>
        <div className="fc-t"><small>Depart</small><b>{f.departure}</b><span>{f.origin}</span></div>
        <div className="fc-line">
          <span className={`stops${f.stops ? " via" : ""}`}>{stops || "Direct"}</span>
          <FlightLine />
          <small>{f.durationMinutes ? formatDuration(f.durationMinutes) : ""}</small>
        </div>
        <div className="fc-t"><small>Arrive</small><b>{f.arrival ?? "--:--"}</b><span>{f.destination}</span></div>
        <div className="price">
          <small>Per adult</small>
          <b>{formatNaira(f.fare)}</b>
          {many && <small>{formatNaira(total)} total{priced?.onRequest.length ? " + on request" : ""}</small>}
        </div>
      </div>
      <div className="fc-meta">
        {cheapest && <span className="tag best">Cheapest</span>}
        {f.cabin !== "Economy" && <span className="tag">{f.cabin}</span>}
        {f.seatsLeft != null && <span className={`tag${f.seatsLeft <= 4 ? " low" : ""}`}>{f.seatsLeft} seat{f.seatsLeft > 1 ? "s" : ""} left</span>}
        {f.baggage && <span>{f.baggage}</span>}
        {f.refundPolicy && <span>{f.refundPolicy}</span>}
        {f.nextFare && <span>Then {formatNaira(f.nextFare)}</span>}
      </div>
    </button>
  );
}
