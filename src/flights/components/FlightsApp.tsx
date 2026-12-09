"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { PRICING_CONFIG, CONTACT } from "@/flights/lib/config";
import { addDays, fromISODate, startOfToday, toISODate } from "@/flights/lib/dates";
import { formatNaira } from "@/flights/lib/money";
import type { FlightOffer, LegKey, SortKey } from "@/flights/features/results/model";
import { paxSummary } from "@/flights/features/search/format";
import { emptyRequest, requestFromQuery, requestToQuery, type SearchRequest } from "@/flights/features/search/model";
import { useFlightSearch } from "@/flights/features/search/useFlightSearch";
import { priceTrip } from "@/flights/features/quote/pricing";
import type { Comparison, QuoteLeg } from "@/flights/features/quote/quoteModel";
import { SearchCard } from "./SearchCard";
import { Results } from "./Results";
import { ComparisonSheet, QuotationSheet } from "./GraphicSheet";

export function FlightsApp() {
  const [request, setRequest] = useState<SearchRequest>(() => ({ ...emptyRequest(), origin: "ABV" }));
  const { state: search, run } = useFlightSearch();
  const [leg, setLeg] = useState<LegKey>("out");
  const [sort, setSort] = useState<SortKey>("cheapest");
  const [airlineFilter, setAirlineFilter] = useState<string | null>(null);
  const [selected, setSelected] = useState<Partial<Record<LegKey, FlightOffer>>>({});
  const [sheet, setSheet] = useState<"quote" | "compare" | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  const start = (req: SearchRequest, scroll = true) => {
    setRequest(req);
    setLeg("out"); setSelected({}); setAirlineFilter(null); setSheet(null);
    run(req);
    window.history.replaceState(null, "", `?${requestToQuery(req)}#results`);
    if (scroll) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
  };

  // A shared results link (?from=..&to=..) runs its search on load.
  useEffect(() => {
    const fromUrl = requestFromQuery(new URLSearchParams(window.location.search));
    if (fromUrl) start(fromUrl);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shiftDate = (days: number) => {
    const key = leg === "out" ? "departDate" : "returnDate";
    const current = request[key];
    if (!current) return;
    const nd = addDays(fromISODate(current), days);
    if (nd < startOfToday()) return;
    const next = { ...request, [key]: toISODate(nd) };
    if (key === "departDate" && next.returnDate && next.returnDate < next.departDate!) next.returnDate = next.departDate;
    if (key === "returnDate" && next.departDate && next.returnDate! < next.departDate) return;
    start(next, false);
  };

  const onSelect = (o: FlightOffer) => {
    const next = { ...selected, [leg]: o };
    setSelected(next);
    if (search?.request.tripType === "ROUND_TRIP" && leg === "out" && !next.ret) {
      setLeg("ret"); setAirlineFilter(null);
      resultsRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const chosen: QuoteLeg[] | null = useMemo(() => {
    if (!search || !selected.out) return null;
    if (search.request.tripType === "ROUND_TRIP" && !selected.ret) return null;
    return [{ label: "Outbound" as const, offer: selected.out }, ...(selected.ret ? [{ label: "Return" as const, offer: selected.ret }] : [])];
  }, [search, selected]);

  const comparison: Comparison | null = useMemo(() => {
    if (!search) return null;
    const legs = (["out", "ret"] as const).flatMap((k) => {
      const l = search.legs[k];
      return l ? [{ label: k === "out" ? ("Outbound" as const) : ("Return" as const), origin: l.origin, destination: l.destination, date: l.date, offers: l.offers, onRequest: l.onRequest }] : [];
    });
    return { request: search.request, legs, generatedAt: new Date(), contact: CONTACT, sample: search.source === "mock", config: PRICING_CONFIG };
  }, [search]);

  const total = chosen && search ? priceTrip(chosen, search.request.passengers, PRICING_CONFIG).total : null;

  return (
    <>
      <header className="hero" id="search">
        <div className="stars" />
        <div className="wrap hero-grid">
          <div>
            <div className="eyebrow"><i /> Flights by TDIS Logistics</div>
            <h1 className="headline">Find your flight.<br /><em>Get your quote</em> in seconds.</h1>
            <p className="lede">Compare live fares across Nigeria&apos;s airlines, pick the flight that suits you, and download a professional quotation, ready to share on WhatsApp or Instagram.</p>
            <div className="trust">
              <div><b>Live</b>airline fares</div>
              <div><b>One</b>image for every option</div>
              <div><b>1-tap</b>PNG quotation</div>
            </div>
          </div>
          <SearchCard request={request} onChange={setRequest} onSearch={(r) => start(r)} />
        </div>
      </header>

      <main>
        <section id="results" ref={resultsRef} className={`wrap${search ? "" : " hidden"}`} aria-live="polite">
          {search && (
            <Results
              search={search} leg={leg} onLeg={(l) => { setLeg(l); setAirlineFilter(null); }}
              sort={sort} onSort={setSort} airlineFilter={airlineFilter} onFilter={setAirlineFilter}
              selected={selected} onSelect={onSelect} onShiftDate={shiftDate}
              onRetry={() => start(search.request, false)}
              onEdit={() => document.getElementById("search")?.scrollIntoView({ behavior: "smooth" })}
              onComparison={() => setSheet("compare")}
            />
          )}
        </section>
      </main>

      <div className={`sumbar${search && selected.out ? " show" : ""}`} aria-hidden={!(search && selected.out)}>
        <div className="wrap">
          <div className="info">
            <b>
              {selected.out && `${selected.out.airline} ${selected.out.departure} ${selected.out.origin}→${selected.out.destination}`}
              {selected.ret && `  +  ${selected.ret.airline} return`}
            </b>
            <span>{chosen ? "Ready for your quotation" : "Now choose your return flight"}</span>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            {total != null && search && (
              <div style={{ textAlign: "right" }}>
                <div className="tot">{formatNaira(total)}</div>
                <div className="muted" style={{ fontSize: 11 }}>{paxSummary(search.request.passengers)} · total</div>
              </div>
            )}
            <button type="button" className="pill-btn" style={{ padding: "13px 18px" }}
              onClick={() => (chosen ? setSheet("quote") : (setLeg("ret"), resultsRef.current?.scrollIntoView({ behavior: "smooth" })))}>
              {chosen ? "Get quotation" : "Choose return"}
            </button>
          </div>
        </div>
      </div>

      {sheet === "quote" && chosen && search && <QuotationSheet request={search.request} legs={chosen} onClose={() => setSheet(null)} />}
      {sheet === "compare" && comparison && <ComparisonSheet comparison={comparison} onClose={() => setSheet(null)} />}
    </>
  );
}
