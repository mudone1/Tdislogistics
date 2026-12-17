"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CONTACT } from "@/flights/lib/config";
import { addDays, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import { formatNaira } from "@/flights/lib/money";
import { sortOffers, type FlightOffer, type LegKey, type SortKey } from "@/flights/features/results/model";
import { paxSummary } from "@/flights/features/search/format";
import { emptyRequest, requestFromQuery, requestToQuery, validateRequest, type SearchRequest } from "@/flights/features/search/model";
import { useFlightSearch } from "@/flights/features/search/useFlightSearch";
import { priceTrip } from "@/flights/features/quote/pricing";
import type { Comparison, QuoteLeg } from "@/flights/features/quote/quoteModel";
import { SearchCard } from "./SearchCard";
import { Results } from "./Results";
import { ComparisonSheet, QuotationSheet } from "./GraphicSheet";

const PARTNERS = [
  ["Air Peace", "p4_logo.svg"], ["Ibom Air", "z9_logo.svg"], ["United Nigeria", "unn_logo.svg"], ["ValueJet", "vj_logo.svg"], ["Arik Air", "w3_logo.svg"],
  ["Enugu Air", "ea_logo.svg"], ["XeJet", "xe_logo.svg"], ["Rano Air", "rn_logo.svg"], ["Aero Contractors", "aero.png"],
];

/** The results panel before the first search: a route sketch and the airlines searched. */
function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-route" aria-hidden="true">
        <span>ABV</span><i /><svg viewBox="0 0 24 24" width="26" height="26"><path fill="currentColor" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" /></svg><i /><span>LOS</span>
      </div>
      <p>Live fares from every airline, in one place.</p>
      <div className="partners">
        {PARTNERS.map(([name, logo]) => <span key={name} title={name}><img src={`/airline-logos/${logo}`} alt={name} width={84} height={28} /></span>)}
      </div>
    </div>
  );
}

export function FlightsApp() {
  const [request, setRequest] = useState<SearchRequest>(() => ({ ...emptyRequest(), origin: "ABV" }));
  const { state: rawSearch, run } = useFlightSearch();
  // A cabin chosen in the search form narrows every flight list (results, date strip, options image).
  const search = useMemo(() => {
    const cabin = rawSearch?.request.cabin;
    if (!rawSearch || !cabin) return rawSearch;
    return { ...rawSearch, legs: rawSearch.legs.map((l) => ({ ...l, offers: l.offers.filter((o) => o.cabin === cabin) })) };
  }, [rawSearch]);
  const [leg, setLeg] = useState<LegKey>(0);
  const [sort, setSort] = useState<SortKey>("cheapest");
  const [airlineFilter, setAirlineFilter] = useState<string | null>(null);
  // The flight chosen for each leg of the journey (index = leg).
  const [selected, setSelected] = useState<(FlightOffer | undefined)[]>([]);
  const [sheet, setSheet] = useState<"quote" | "compare" | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  const start = (req: SearchRequest, scroll = true, keepLeg = false) => {
    setRequest(req);
    if (!keepLeg) setLeg(0);
    setSelected([]); setAirlineFilter(null); setSheet(null);
    run(req);
    window.history.replaceState(null, "", `?${requestToQuery(req)}#results`);
    if (scroll) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
  };

  // A shared results link (?from=..&to=..) runs its search on load.
  useEffect(() => {
    const fromUrl = requestFromQuery(new URLSearchParams(window.location.search));
    if (fromUrl) start(fromUrl);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const legCount = search?.legs.length ?? 0;

  // The date strip moves the date of the leg on screen; the rest of the
  // journey stays as it is (a change that breaks the order is refused).
  const shiftDate = (days: number) => {
    if (!search) return;
    const req = search.request;
    const cur = search.legs[leg]?.date;
    if (!cur) return;
    const nd = addDays(fromISODate(cur), days);
    if (nd < startOfToday()) return;
    const iso = toISODate(nd);
    let next: SearchRequest;
    if (leg === 0) {
      next = { ...req, departDate: iso };
      if (next.returnDate && next.returnDate < iso) next.returnDate = iso;
    } else if (req.tripType === "ROUND_TRIP") {
      next = { ...req, returnDate: iso };
    } else {
      next = { ...req, nextLegs: req.nextLegs.map((l, i) => (i === leg - 1 ? { ...l, date: iso } : l)) };
    }
    if (!validateRequest(next).ok) return;
    // Flights already chosen on the other legs stay chosen.
    const keep = selected.map((s, i) => (i === leg ? undefined : s));
    start(next, false, true);
    setSelected(keep);
  };

  const onSelect = (o: FlightOffer) => {
    const next = [...selected];
    next[leg] = o;
    setSelected(next);
    // Move on to the next flight still to choose.
    const todo = Array.from({ length: legCount }, (_, i) => i).find((i) => i > leg && !next[i]) ??
      Array.from({ length: legCount }, (_, i) => i).find((i) => !next[i]);
    if (todo != null && todo !== leg) {
      setLeg(todo); setAirlineFilter(null);
      resultsRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const chosen: QuoteLeg[] | null = useMemo(() => {
    if (!search || search.legs.length === 0) return null;
    if (search.legs.some((_, i) => !selected[i])) return null;
    return search.legs.map((l, i) => ({ label: l.label, offer: selected[i]! }));
  }, [search, selected]);

  // The options image holds exactly what the list shows: every flight, with
  // the same airline filter and order (TDIS, 2026-12-17).
  const comparison: Comparison | null = useMemo(() => {
    if (!search) return null;
    const legs = search.legs.map((l, i) => ({
      label: l.label,
      origin: l.origin,
      destination: l.destination,
      date: l.date,
      offers: sortOffers(l.offers.filter((o) => i !== leg || !airlineFilter || o.airline === airlineFilter), sort),
      onRequest: l.onRequest,
    }));
    return { request: search.request, legs, generatedAt: new Date(), contact: CONTACT };
  }, [search, leg, airlineFilter, sort]);

  const pricing = chosen && search ? priceTrip(chosen, search.request.passengers) : null;
  const picked = selected.filter(Boolean).length;
  const nextToChoose = search ? search.legs.findIndex((_, i) => !selected[i]) : -1;

  return (
    <>
      <div className="stage">
        <div className="wrap">
          <div className={`app${search ? " has-results" : ""}`}>
            <aside className="panel-search" id="search">
              <h1 className="headline">Best flight deals with <em>TDIS</em></h1>
              <SearchCard request={request} onChange={setRequest} onSearch={(r) => start(r)} />
            </aside>

            <main className="panel-results">
              {!search && <EmptyState />}
              <section id="results" ref={resultsRef} className={search ? "" : "hidden"} aria-live="polite">
                {search && (
                  <Results
                    search={search} leg={leg} onLeg={(l) => { setLeg(l); setAirlineFilter(null); }}
                    sort={sort} onSort={setSort} airlineFilter={airlineFilter} onFilter={setAirlineFilter}
                    selected={selected} onSelect={onSelect} onShiftDate={shiftDate}
                    onRetry={() => start(search.request, false)}
                    onSearchAllAirlines={() => start({ ...search.request, airlines: [] }, false, true)}
                    onEdit={() => document.getElementById("search")?.scrollIntoView({ behavior: "smooth" })}
                    onComparison={() => setSheet("compare")}
                  />
                )}
              </section>
            </main>
          </div>
        </div>
      </div>

      <div className={`sumbar${search && picked ? " show" : ""}`} aria-hidden={!(search && picked)}>
        <div className="wrap">
          <div className="info">
            <b>
              {search?.legs.map((l, i) => selected[i] && `${i ? "  +  " : ""}${selected[i]!.airline} ${selected[i]!.departure} ${l.origin}→${l.destination}`)}
            </b>
            <span>{chosen ? `Ready for your quotation${legCount > 1 ? ` · ${legCount} flights` : ""}` : `${picked} of ${legCount} flights chosen · now choose ${search?.legs[nextToChoose]?.label.toLowerCase() ?? "the next flight"}`}</span>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            {pricing && search && (
              <div style={{ textAlign: "right" }}>
                <div className="tot">{formatNaira(pricing.total)}</div>
                <div className="muted" style={{ fontSize: 11 }}>{paxSummary(search.request.passengers)} · total{pricing.onRequest.length ? " + on request" : ""}</div>
              </div>
            )}
            <button type="button" className="pill-btn" style={{ padding: "13px 18px" }}
              onClick={() => (chosen ? setSheet("quote") : (setLeg(Math.max(0, nextToChoose)), resultsRef.current?.scrollIntoView({ behavior: "smooth" })))}>
              {chosen ? "Get quotation" : `Choose ${search?.legs[nextToChoose]?.label.toLowerCase() ?? "next flight"}`}
            </button>
          </div>
        </div>
      </div>

      {sheet === "quote" && chosen && search && <QuotationSheet request={search.request} legs={chosen} onClose={() => setSheet(null)} />}
      {sheet === "compare" && comparison && <ComparisonSheet comparison={comparison} onClose={() => setSheet(null)} />}
    </>
  );
}
