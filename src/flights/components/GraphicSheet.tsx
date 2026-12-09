"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatNaira } from "@/flights/lib/money";
import { buildQuote, FARE_CHANGE_NOTE, newQuoteRef, type Comparison, type PassengerDetails, type QuoteLeg } from "@/flights/features/quote/quoteModel";
import { pricingNotes } from "@/flights/features/quote/pricing";
import { renderQuotation } from "@/flights/features/quote/graphics/renderQuotation";
import { renderComparison } from "@/flights/features/quote/graphics/renderComparison";
import { canShareFiles, downloadPng, sharePng } from "@/flights/features/quote/download";
import type { SearchRequest } from "@/flights/features/search/model";

function useFont() {
  const [font, setFont] = useState("Inter, system-ui, sans-serif");
  useEffect(() => setFont(getComputedStyle(document.body).fontFamily || font), []); // eslint-disable-line react-hooks/exhaustive-deps
  return font;
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = ""; };
  }, [onClose]);
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head"><h3>{title}</h3><button type="button" className="x" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

function Actions({ canvas, filename, title, ready }: { canvas: React.RefObject<HTMLCanvasElement | null>; filename: string; title: string; ready: boolean }) {
  const [msg, setMsg] = useState("");
  const [share, setShare] = useState(false);
  useEffect(() => setShare(canShareFiles()), []);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); setMsg(done); } catch (e) { console.error(e); setMsg("Couldn't create the image. Please try again."); }
  };
  return (
    <>
      <div className="q-actions">
        <button type="button" className="btn-gold" disabled={!ready} onClick={() => canvas.current && run(() => downloadPng(canvas.current!, filename), "Downloaded.")}>⬇ Download PNG</button>
        {share && <button type="button" className="btn-ghost" disabled={!ready} onClick={() => canvas.current && run(() => sharePng(canvas.current!, filename, title), "")}>Share</button>}
      </div>
      <div className="note" aria-live="polite">1080 × 1350 px (Instagram portrait), sharp on WhatsApp too. {msg}</div>
    </>
  );
}

export function QuotationSheet({ request, legs, onClose }: { request: SearchRequest; legs: QuoteLeg[]; onClose: () => void }) {
  const font = useFont();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ref] = useState(() => newQuoteRef());
  const [pd, setPd] = useState<PassengerDetails>({ title: "", name: "", phone: "", email: "" });
  const [ready, setReady] = useState(false);
  const quote = useMemo(() => buildQuote(request, legs, pd, { ref }), [request, legs, pd, ref]);
  const p = quote.pricing;

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { if (canvas.current) renderQuotation(canvas.current, quote, font).then(() => live && setReady(true)); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [quote, font]);

  const set = (k: keyof PassengerDetails) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setPd({ ...pd, [k]: e.target.value });
  return (
    <Sheet title="Your quotation" onClose={onClose}>
      <div className="q-grid">
        <div className="q-form">
          <div className="muted" style={{ fontSize: 13 }}>Add passenger details to show on the quotation (optional). They stay on this device.</div>
          <label htmlFor="qName">Lead passenger</label>
          <div className="two">
            <select aria-label="Title" value={pd.title} onChange={set("title")}>
              {["", "Mr", "Mrs", "Ms", "Miss", "Dr"].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input id="qName" placeholder="Full name" value={pd.name} onChange={set("name")} maxLength={60} />
          </div>
          <label htmlFor="qPhone">Phone</label>
          <input id="qPhone" inputMode="tel" placeholder="080…" value={pd.phone} onChange={set("phone")} maxLength={24} />
          <label htmlFor="qEmail">Email</label>
          <input id="qEmail" inputMode="email" placeholder="you@example.com" value={pd.email} onChange={set("email")} maxLength={60} />
          <div className="breakdown">
            {p.lines.map((l, i) => (
              <div className="l" key={i}>
                <span>{legs.length > 1 ? `${l.leg} · ` : ""}{l.count} × {l.type} @ {l.unit == null ? "on request" : formatNaira(l.unit)}{l.type !== "Adult" ? " *" : ""}</span>
                <span>{l.amount == null ? "On request" : formatNaira(l.amount)}</span>
              </div>
            ))}
            <div className="l"><span>Taxes & charges</span><span>Included in fare</span></div>
            <div className="l t"><span>Total</span><span>{formatNaira(p.total)}</span></div>
          </div>
          {pricingNotes(p).map((n) => <div className="note" key={n}>* {n}</div>)}
          <div className="note fare-change"><b>{FARE_CHANGE_NOTE}</b></div>
          <Actions canvas={canvas} ready={ready} filename={`TDIS-Quote-${ref.replace(/^TDIS-/, "")}.png`} title="Flight quotation" />
        </div>
        <div className="q-preview"><canvas ref={canvas} aria-label="Quotation preview" /></div>
      </div>
    </Sheet>
  );
}

export function ComparisonSheet({ comparison, onClose }: { comparison: Comparison; onClose: () => void }) {
  const font = useFont();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    if (canvas.current) renderComparison(canvas.current, comparison, font).then(() => live && setReady(true));
    return () => { live = false; };
  }, [comparison, font]);
  const r = comparison.request;
  return (
    <Sheet title="All flight options" onClose={onClose}>
      <div className="q-grid">
        <div className="q-form">
          <div className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
            Every airline on this search in one image: each airline&apos;s cheapest fare{r.tripType === "ROUND_TRIP" ? " for both legs" : r.tripType === "MULTI_CITY" ? " for every flight of the journey" : ""}, per adult and for your whole party.
            Pick a single flight from the list to get a full quotation instead.
          </div>
          <div className="note fare-change"><b>{FARE_CHANGE_NOTE}</b></div>
          <Actions canvas={canvas} ready={ready} filename={`TDIS-Flight-Options-${r.origin}-${r.destination}-${r.departDate}.png`} title="Flight options" />
        </div>
        <div className="q-preview"><canvas ref={canvas} aria-label="Flight options preview" /></div>
      </div>
    </Sheet>
  );
}
