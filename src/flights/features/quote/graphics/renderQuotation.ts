import { airlineInitials, airlineLogo } from "@/flights/lib/airlines";
import { cityOf } from "@/flights/lib/airports";
import { formatDuration, formatLongDate, MON } from "@/flights/lib/dates";
import { formatNaira } from "@/flights/lib/money";
import { paxSummary } from "@/flights/features/search/format";
import { FARE_CHANGE_NOTE, quoteTerms, type Quote } from "../quoteModel";
import { displayRef, TDIS_BRAND, type Brand } from "../branding/brand";
import { themeFor } from "../branding/theme";
import { brandLogo, ensureFonts, footerBand, GRAPHIC, headerBand, loadImage, makeCanvas, Pen, logoWatermark } from "./canvasKit";

// The single-trip quotation, 1080 × 1350 (Instagram portrait). Laid out as
// blocks whose spacing stretches or shrinks so one-way and round-trip
// quotations both fill the frame without overflowing. Colours, logo and
// contact details come from the brand (TDIS by default).
const FOOTER_H = 84;
const TOP = 310;

export async function renderQuotation(canvas: HTMLCanvasElement, q: Quote, font: string, brand: Brand = TDIS_BRAND): Promise<void> {
  await ensureFonts(font);
  const logo = await brandLogo(brand);
  const marks = await Promise.all(q.legs.map((l) => { const s = airlineLogo(l.offer.airline); return s ? loadImage(s) : null; }));

  const theme = themeFor(brand.colors);
  const terms = quoteTerms(q, brand.kind === "tdis" ? "TDIS" : brand.company);
  const H = GRAPHIC.H;
  const ctx = makeCanvas(canvas, H);
  const pen = new Pen(ctx, font, theme, H);
  const C = pen.t;
  ctx.fillStyle = C.page; ctx.fillRect(0, 0, GRAPHIC.W, H);

  const issued = q.issuedAt;
  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  headerBand(pen, brand, logo, TOP, "FLIGHT QUOTATION", [displayRef(brand, q.ref), `Issued ${issued.getDate()} ${MON[issued.getMonth()]} ${issued.getFullYear()}, ${hhmm(issued)}`]);

  // Route hero inside the header band: first departure to final destination
  // (multi-city lists the stops in between).
  const multiCity = q.request.tripType === "MULTI_CITY";
  const o = q.legs[0]!.offer.origin, d = multiCity ? q.legs.at(-1)!.offer.destination : q.legs[0]!.offer.destination;
  pen.text(o, 56, 258, 88, C.onHead, 800);
  pen.text(d, 1024, 258, 88, C.onHead, 800, "right");
  pen.text(cityOf(o).toUpperCase(), 58, 290, 16, C.onHeadSoft, 600, "left", 2);
  pen.text(cityOf(d).toUpperCase(), 1022, 290, 16, C.onHeadSoft, 600, "right", 2);
  pen.dashed(300, 228, 780, 228, C.onHead, 3);
  ctx.beginPath(); ctx.arc(540, 228, 28, 0, Math.PI * 2); ctx.fillStyle = C.accent; ctx.fill();
  pen.plane(540, 228, 32, C.white);
  const tag = multiCity ? `MULTI-CITY · ${q.legs.length} FLIGHTS` : q.request.tripType === "ROUND_TRIP" ? "ROUND TRIP" : "ONE-WAY";
  pen.text(tag, 540, 186, 15, C.onHead, 800, "center", 3);
  if (multiCity) pen.text(`via ${q.legs.slice(0, -1).map((l) => cityOf(l.offer.destination)).join(", ")}`, 540, 290, 15, C.onHeadSoft, 600, "center");

  // ---- blocks below the header ----
  const blocks = quotationBlocks(pen, q, terms, marks);
  const free = H - FOOTER_H - TOP - blocks.reduce((s, b) => s + b.h, 0);
  const gap = Math.max(4, Math.min(56, free / (blocks.length + 1)));
  let y = TOP + gap;
  for (const b of blocks) { b.draw(y); y += b.h + gap; }

  footerBand(pen, H - FOOTER_H, brand);
  logoWatermark(pen, brand, logo, TOP, H - FOOTER_H);
}

function quotationBlocks(pen: Pen, q: Quote, terms: string[], marks: (HTMLImageElement | null)[] = []) {
  const p = q.pricing;
  // Three or more flights: compact flight cards. Many fare lines: one line per flight.
  const compact = q.legs.length > 2;
  const grouped = p.lines.length > 4;
  const rowH = compact ? 30 : 34;
  const breakdownRows = (grouped ? q.legs.length : p.lines.length) + 1; // + charges
  const blocks: { h: number; draw: (y: number) => void }[] = [
    { h: 88, draw: (y) => drawPassengers(pen, q, y) },
    ...q.legs.map((leg, i) => (compact
      ? { h: LEG_COMPACT_H, draw: (y: number) => drawLegCompact(pen, leg, marks[i] ?? null, y) }
      : { h: 186, draw: (y: number) => drawLeg(pen, leg, marks[i] ?? null, y) })),
    { h: 30 + 16 + breakdownRows * rowH + 66, draw: (y) => drawBreakdown(pen, q, y, grouped, rowH) },
    // Heights measured from the wrapped text, so nothing runs under the footer.
    { h: 30 + terms.reduce((s, t) => s + pen.lines(`•  ${t}`, 968, 13.5) * 20 + 2, 0), draw: (y) => drawTerms(pen, terms, y) },
    { h: pen.lines(FARE_CHANGE_NOTE, 968, 15, 800) * 21 + 4, draw: (y) => pen.para(FARE_CHANGE_NOTE, 56, y + 18, 968, 15, 21, pen.t.ink, 800) },
  ];
  return blocks;
}

function drawPassengers(pen: Pen, q: Quote, y: number) {
  const C = pen.t;
  pen.rect(56, y, 968, 88, 20, C.white);
  pen.text("PASSENGER", 88, y + 32, 13, C.grey, 700, "left", 2);
  const who = [q.passenger.title, q.passenger.name].filter((s) => s.trim()).join(" ");
  pen.fit(who || "Not specified", 88, y + 66, 470, 26, C.ink, 700);
  pen.text("TRAVELLERS", 600, y + 32, 13, C.grey, 700, "left", 2);
  pen.text(paxSummary(q.request.passengers), 600, y + 66, 24, C.ink, 700);
  const contact = [q.passenger.phone, q.passenger.email].filter((s) => s.trim()).join("  ·  ");
  if (contact) pen.fit(contact, 88, y + 84, 470, 12, C.grey, 500);
}

function drawLeg(pen: Pen, leg: Quote["legs"][number], mark: HTMLImageElement | null, y: number) {
  const C = pen.t;
  const f = leg.offer, ctx = pen.ctx, h = 186;
  pen.rect(56, y, 968, h, 22, C.white);
  // ticket perforation
  const py = y + 78;
  ctx.fillStyle = C.page; ctx.beginPath(); ctx.arc(56, py, 14, 0, Math.PI * 2); ctx.arc(1024, py, 14, 0, Math.PI * 2); ctx.fill();
  pen.dashed(82, py, 998, py, C.line, 2);

  pen.airlineMark(mark, airlineInitials(f.airline), 112, y + 40, 26);
  pen.fit(f.airline, 152, y + 38, 520, 24, C.ink, 800);
  const sub = [f.flightNumber, f.fareClass ?? f.cabin, f.baggage].filter(Boolean).join("  ·  ");
  pen.fit(sub, 152, y + 62, 600, 15, C.grey, 500);
  legBadge(pen, leg.label, 994, y + 22);

  pen.text(formatLongDate(f.date), 88, y + 108, 15, C.grey, 600);
  pen.text(f.departure, 88, y + 152, 46, C.ink, 800);
  pen.text(`${f.origin} · ${cityOf(f.origin)}`, 88, y + 176, 15, C.grey, 600);
  pen.text(f.arrival ?? "--:--", 992, y + 152, 46, C.ink, 800, "right");
  pen.text(`${cityOf(f.destination)} · ${f.destination}`, 992, y + 176, 15, C.grey, 600, "right");
  pen.dashed(330, y + 136, 750, y + 136, C.accentLight, 2.5);
  pen.plane(540, y + 136, 28, C.accent);
  if (f.durationMinutes) pen.text(formatDuration(f.durationMinutes), 540, y + 116, 15, C.ink, 700, "center");
  const stops = f.stops == null ? "" : f.stops === 0 ? "Direct" : `${f.stops} stop${f.stops > 1 ? "s" : ""}${f.via ? ` · ${f.via}` : ""}`;
  if (stops) pen.text(stops, 540, y + 166, 14, C.grey, 600, "center");
  if (f.refundPolicy) pen.fit(f.refundPolicy, 992, y + 108, 360, 14, C.grey, 500, "right");
}

function drawBreakdown(pen: Pen, q: Quote, y: number, grouped: boolean, rowH: number) {
  const C = pen.t;
  const p = q.pricing, multi = q.legs.length > 1;
  pen.text("FARE BREAKDOWN", 56, y + 18, 14, C.grey, 800, "left", 3);
  const top = y + 30, rows = (grouped ? q.legs.length : p.lines.length) + 1, h = 16 + rows * rowH + 66;
  pen.rect(56, top, 968, h, 20, C.white);
  let ly = top + 40;
  if (grouped) {
    // One line per flight: who travels on it, and its subtotal.
    for (const sub of p.legSubtotals) {
      const lines = p.lines.filter((l) => l.leg === sub.leg);
      const who = lines.map((l) => `${l.count} ${l.type}${l.count > 1 ? (l.type === "Child" ? "ren" : "s") : ""}${l.amount == null ? " (on request)" : ""}`).join(", ");
      pen.fit(`${sub.leg} · ${lines[0]?.airline ?? ""}`, 88, ly, 300, 17, C.ink, 600);
      pen.fit(who, 640, ly, 260, 15, C.grey, 500, "right");
      pen.text(formatNaira(sub.amount), 992, ly, 18, C.ink, 700, "right");
      ly += rowH;
    }
  } else for (const l of p.lines) {
    pen.text(`${multi ? `${l.leg} · ` : ""}${l.count} × ${l.type}${l.type !== "Adult" ? " *" : ""}`, 88, ly, 18, C.ink, 600);
    pen.text(l.unit == null ? "on request" : `@ ${formatNaira(l.unit)}`, 640, ly, 17, C.grey, 500, "right");
    pen.text(l.amount == null ? "On request" : formatNaira(l.amount), 992, ly, l.amount == null ? 17 : 19, l.amount == null ? C.grey : C.ink, 700, "right");
    ly += rowH;
  }
  pen.text("Taxes & charges", 88, ly, 18, C.ink, 600);
  pen.text("Included in fare", 992, ly, 17, C.grey, 600, "right");
  const ty = top + h - 62;
  pen.rect(56, ty, 968, 62, [0, 0, 20, 20], C.foot);
  pen.text("TOTAL", 88, ty + 40, 18, C.onFoot, 800, "left", 3);
  pen.text(`${formatNaira(p.perAdult)} per adult`, 600, ty + 39, 15, C.onFootSoft, 500, "right");
  pen.text(formatNaira(p.total), 992, ty + 43, 34, C.onFoot, 800, "right");
}

function drawTerms(pen: Pen, terms: string[], y: number) {
  const C = pen.t;
  pen.text("TERMS", 56, y + 14, 13, C.grey, 800, "left", 3);
  let ty = y + 38;
  for (const t of terms) ty = pen.para(`•  ${t}`, 56, ty, 968, 13.5, 20, C.grey) + 2;
}

const LEG_COMPACT_H = 92;

/** "OUTBOUND" / "RETURN" / "FLIGHT 2" pill, right-aligned at x. */
function legBadge(pen: Pen, label: string, right: number, top: number) {
  const C = pen.t;
  const ret = label === "Return";
  const text = label.toUpperCase();
  const w = Math.max(112, pen.width(text, 13, 800) + 2 * text.length + 32);
  pen.rect(right - w, top, w, 34, 17, ret ? C.badgeRet : C.badgeOut);
  pen.text(text, right - w / 2, top + 23, 13, ret ? C.badgeRetText : C.label, 800, "center", 2);
}

// Three or more flights: one compact card per flight, so the whole journey
// fits the same 1080 × 1350 quotation.
function drawLegCompact(pen: Pen, leg: Quote["legs"][number], mark: HTMLImageElement | null, y: number) {
  const C = pen.t;
  const f = leg.offer, h = LEG_COMPACT_H;
  pen.rect(56, y, 968, h, 20, C.white);
  pen.airlineMark(mark, airlineInitials(f.airline), 104, y + 32, 22);
  pen.fit(f.airline, 140, y + 30, 330, 21, C.ink, 800);
  const sub = [f.flightNumber, f.fareClass ?? f.cabin].filter(Boolean).join("  ·  ");
  pen.fit(sub, 140, y + 50, 330, 14, C.grey, 500);
  pen.text(formatLongDate(f.date), 88, y + 78, 14, C.grey, 600);
  legBadge(pen, leg.label, 994, y + 12);
  pen.text(f.departure, 560, y + 54, 34, C.ink, 800, "right");
  pen.text(f.origin, 560, y + 78, 14, C.grey, 700, "right");
  pen.plane(640, y + 43, 22, C.accent);
  if (f.durationMinutes) pen.text(formatDuration(f.durationMinutes), 640, y + 78, 13, C.grey, 600, "center");
  pen.text(f.arrival ?? "--:--", 720, y + 54, 34, C.ink, 800);
  pen.text(f.destination, 720, y + 78, 14, C.grey, 700);
  pen.text(formatNaira(f.fare), 994, y + 78, 15, C.ink, 700, "right");
}
