"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { filePrefix, type Brand } from "@/flights/features/quote/branding/brand";
import { BrandingPanel, useBranding } from "./BrandingPanel";
import { formatNaira } from "@/flights/lib/money";
import { buildQuote, FARE_CHANGE_NOTE, newQuoteRef, type Comparison, type PassengerDetails, type QuoteLeg } from "@/flights/features/quote/quoteModel";
import { pricingNotes } from "@/flights/features/quote/pricing";
import { renderQuotation } from "@/flights/features/quote/graphics/renderQuotation";
import { renderComparison } from "@/flights/features/quote/graphics/renderComparison";
import { canShareFiles, downloadPngs, sharePngs } from "@/flights/features/quote/download";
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

/** Download / share every page of the image (most images have one page). */
function Actions({ canvases, filename, title, ready }: { canvases: () => HTMLCanvasElement[]; filename: string; title: string; ready: boolean }) {
  const [msg, setMsg] = useState("");
  const [share, setShare] = useState(false);
  useEffect(() => setShare(canShareFiles()), []);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); setMsg(done); } catch (e) { console.error(e); setMsg("Couldn't create the image. Please try again."); }
  };
  const list = ready ? canvases() : [];
  const many = list.length > 1;
  const names = () => list.map((_, i) => (many ? filename.replace(/\.png$/, `-${i + 1}-of-${list.length}.png`) : filename));
  const size = list[0] ? `1080 × ${Math.round(list[0].height / 2)} px` : "1080 px wide";
  return (
    <>
      <div className="q-actions">
        <button type="button" className="btn-gold" disabled={!ready} onClick={() => run(() => downloadPngs(list, names()), many ? `Downloaded ${list.length} images.` : "Downloaded.")}>⬇ Download PNG{many ? `s (${list.length})` : ""}</button>
        {share && <button type="button" className="btn-ghost" disabled={!ready} onClick={() => run(() => sharePngs(list, names(), title), "")}>Share</button>}
      </div>
      <div className="note" aria-live="polite">{many ? `${list.length} pages, ${size} each` : size}, sharp on WhatsApp and Instagram. {msg}</div>
    </>
  );
}

/** Re-render when the brand changes, a moment after the last keystroke. */
function useDebounced<T>(value: T, ms = 150): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function QuotationSheet({ request, legs, onClose }: { request: SearchRequest; legs: QuoteLeg[]; onClose: () => void }) {
  const font = useFont();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ref] = useState(() => newQuoteRef());
  const [pd, setPd] = useState<PassengerDetails>({ title: "", name: "", phone: "", email: "" });
  const [ready, setReady] = useState(false);
  const branding = useBranding();
  const brand = useDebounced<Brand>(branding.brand);
  const quote = useMemo(() => buildQuote(request, legs, pd, { ref }), [request, legs, pd, ref]);
  const p = quote.pricing;

  useEffect(() => {
    let live = true;
    setReady(false);
    const t = setTimeout(() => { if (canvas.current) renderQuotation(canvas.current, quote, font, brand).then(() => live && setReady(true)); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [quote, font, brand]);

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
          <BrandingPanel state={branding} previewId="quotePreview" />
          <Actions canvases={() => (canvas.current ? [canvas.current] : [])} ready={ready && brand === branding.brand} filename={`${filePrefix(brand)}-Quote-${ref.replace(/^TDIS-/, "")}.png`} title="Flight quotation" />
        </div>
        <div className="q-preview" id="quotePreview"><canvas ref={canvas} aria-label="Quotation preview" /></div>
      </div>
    </Sheet>
  );
}

export function ComparisonSheet({ comparison, onClose }: { comparison: Comparison; onClose: () => void }) {
  const font = useFont();
  const canvas = useRef<HTMLCanvasElement>(null);
  const extra = useRef<(HTMLCanvasElement | null)[]>([]);
  const [pageCount, setPageCount] = useState(1);
  const [ready, setReady] = useState(false);
  const branding = useBranding();
  const brand = useDebounced<Brand>(branding.brand);
  // Page 1 first (it tells us how many pages there are), then the rest.
  useEffect(() => {
    let live = true;
    setReady(false);
    (async () => {
      if (!canvas.current) return;
      const { pages } = await renderComparison(canvas.current, comparison, font, brand, 0);
      if (!live) return;
      setPageCount(pages.length);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      for (let i = 1; i < pages.length; i++) {
        const c = extra.current[i - 1];
        if (c) await renderComparison(c, comparison, font, brand, i);
      }
      if (live) setReady(true);
    })();
    return () => { live = false; };
  }, [comparison, font, brand, pageCount]);
  const r = comparison.request;
  const all = () => [canvas.current, ...extra.current.slice(0, pageCount - 1)].filter((c): c is HTMLCanvasElement => !!c);
  return (
    <Sheet title="All flight options" onClose={onClose}>
      <div className="q-grid">
        <div className="q-form">
          <div className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
            Every airline on this search in one image: each airline&apos;s cheapest fare{r.tripType === "ROUND_TRIP" ? " for both legs" : r.tripType === "MULTI_CITY" ? " for every flight of the journey" : ""}, per adult and for your whole party.
            Pick a single flight from the list to get a full quotation instead.
          </div>
          <div className="note fare-change"><b>{FARE_CHANGE_NOTE}</b></div>
          <BrandingPanel state={branding} previewId="optionsPreview" />
          <Actions canvases={all} ready={ready && brand === branding.brand} filename={`${filePrefix(brand)}-Flight-Options-${r.origin}-${r.destination}-${r.departDate}.png`} title="Flight options" />
        </div>
        <div className="q-preview pages" id="optionsPreview">
          <canvas ref={canvas} aria-label={pageCount > 1 ? `Flight options preview, page 1 of ${pageCount}` : "Flight options preview"} />
          {Array.from({ length: pageCount - 1 }, (_, i) => (
            <canvas key={i} ref={(el) => { extra.current[i] = el; }} aria-label={`Flight options preview, page ${i + 2} of ${pageCount}`} />
          ))}
        </div>
      </div>
    </Sheet>
  );
}
