import { airlineInitials, airlineLogo } from "@/skyline/lib/airlines";
import { cityOf } from "@/skyline/lib/airports";
import { formatDuration, formatLongDate, MON } from "@/skyline/lib/dates";
import { formatNaira } from "@/skyline/lib/money";
import { paxSummary } from "@/skyline/features/search/format";
import { quoteTerms, type Quote } from "../quoteModel";
import { C, ensureFonts, footerBand, GRAPHIC, headerBand, loadImage, makeCanvas, Pen, sampleStamp } from "./canvasKit";

// The single-trip quotation, 1080 × 1350 (Instagram portrait). Laid out as
// blocks whose spacing stretches or shrinks so one-way and round-trip
// quotations both fill the frame without overflowing.
const FOOTER_H = 84;
const TOP = 310;

export async function renderQuotation(canvas: HTMLCanvasElement, q: Quote, font: string): Promise<void> {
  await ensureFonts(font);
  const logo = await loadImage("/skyline/brand/tdis-logo.jpeg");
  const marks = await Promise.all(q.legs.map((l) => { const s = airlineLogo(l.offer.airline); return s ? loadImage(s) : null; }));

  const ctx = makeCanvas(canvas);
  const pen = new Pen(ctx, font);
  ctx.fillStyle = C.page; ctx.fillRect(0, 0, GRAPHIC.W, GRAPHIC.H);

  const issued = q.issuedAt;
  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  headerBand(pen, logo, TOP, "FLIGHT QUOTATION", [q.ref, `Issued ${issued.getDate()} ${MON[issued.getMonth()]} ${issued.getFullYear()}, ${hhmm(issued)}`]);

  // Route hero inside the header band.
  const o = q.request.origin!, d = q.request.destination!;
  pen.text(o, 56, 258, 88, C.white, 800);
  pen.text(d, 1024, 258, 88, C.white, 800, "right");
  pen.text(cityOf(o).toUpperCase(), 58, 290, 16, C.mist, 600, "left", 2);
  pen.text(cityOf(d).toUpperCase(), 1022, 290, 16, C.mist, 600, "right", 2);
  pen.dashed(300, 228, 780, 228, C.goldLight, 3);
  ctx.beginPath(); ctx.arc(540, 228, 28, 0, Math.PI * 2); ctx.fillStyle = C.gold; ctx.fill();
  pen.plane(540, 228, 32, C.white);
  pen.text(q.request.tripType === "ROUND_TRIP" ? "ROUND TRIP" : "ONE-WAY", 540, 186, 15, C.goldLight, 800, "center", 3);

  // ---- blocks below the header ----
  const p = q.pricing;
  const terms = quoteTerms(q);
  const breakdownRows = p.lines.length + 1; // + charges
  const blocks: { h: number; draw: (y: number) => void }[] = [
    { h: 88, draw: (y) => drawPassengers(pen, q, y) },
    ...q.legs.map((leg, i) => ({ h: 186, draw: (y: number) => drawLeg(pen, leg, marks[i] ?? null, y) })),
    { h: 30 + 16 + breakdownRows * 34 + 66, draw: (y) => drawBreakdown(pen, q, y) },
    { h: 26 + terms.length * 22 + 8, draw: (y) => drawTerms(pen, terms, y) },
  ];
  const free = GRAPHIC.H - FOOTER_H - TOP - blocks.reduce((s, b) => s + b.h, 0);
  const gap = Math.max(10, Math.min(56, free / (blocks.length + 1)));
  let y = TOP + gap;
  for (const b of blocks) { b.draw(y); y += b.h + gap; }

  footerBand(pen, GRAPHIC.H - FOOTER_H, q.contact);
  if (q.sample) sampleStamp(pen);
}

function drawPassengers(pen: Pen, q: Quote, y: number) {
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
  const out = leg.label === "Outbound";
  pen.rect(862, y + 22, 132, 34, 17, out ? "#E8F1F7" : "#F6EDE4");
  pen.text(leg.label.toUpperCase(), 928, y + 45, 13, out ? C.navy : "#8B5E3C", 800, "center", 2);

  pen.text(formatLongDate(f.date), 88, y + 108, 15, C.grey, 600);
  pen.text(f.departure, 88, y + 152, 46, C.ink, 800);
  pen.text(`${f.origin} · ${cityOf(f.origin)}`, 88, y + 176, 15, C.grey, 600);
  pen.text(f.arrival ?? "--:--", 992, y + 152, 46, C.ink, 800, "right");
  pen.text(`${cityOf(f.destination)} · ${f.destination}`, 992, y + 176, 15, C.grey, 600, "right");
  pen.dashed(330, y + 136, 750, y + 136, C.goldLight, 2.5);
  pen.plane(540, y + 136, 28, C.gold);
  if (f.durationMinutes) pen.text(formatDuration(f.durationMinutes), 540, y + 116, 15, C.ink, 700, "center");
  const stops = f.stops == null ? "" : f.stops === 0 ? "Direct" : `${f.stops} stop${f.stops > 1 ? "s" : ""}${f.via ? ` · ${f.via}` : ""}`;
  if (stops) pen.text(stops, 540, y + 166, 14, C.grey, 600, "center");
  if (f.refundPolicy) pen.fit(f.refundPolicy, 992, y + 108, 360, 14, C.grey, 500, "right");
}

function drawBreakdown(pen: Pen, q: Quote, y: number) {
  const p = q.pricing, multi = q.legs.length > 1;
  pen.text("FARE BREAKDOWN", 56, y + 18, 14, C.grey, 800, "left", 3);
  const top = y + 30, rows = p.lines.length + 1, h = 16 + rows * 34 + 66;
  pen.rect(56, top, 968, h, 20, C.white);
  let ly = top + 40;
  for (const l of p.lines) {
    pen.text(`${multi ? `${l.leg} · ` : ""}${l.count} × ${l.type}${l.estimate ? " *" : ""}`, 88, ly, 18, C.ink, 600);
    pen.text(`@ ${formatNaira(l.unit)}`, 640, ly, 17, C.grey, 500, "right");
    pen.text(formatNaira(l.amount), 992, ly, 19, C.ink, 700, "right");
    ly += 34;
  }
  pen.text(p.serviceCharge ? `Service charge (${p.passengers} × ${formatNaira(p.serviceCharge / p.passengers)})` : "Taxes & charges", 88, ly, 18, C.ink, 600);
  pen.text(p.serviceCharge ? formatNaira(p.serviceCharge) : "Included in fare", 992, ly, 17, C.grey, 600, "right");
  const ty = top + h - 62;
  pen.rect(56, ty, 968, 62, [0, 0, 20, 20], C.night);
  pen.text("TOTAL", 88, ty + 40, 18, C.goldLight, 800, "left", 3);
  pen.text(`${formatNaira(p.perAdult)} per adult`, 600, ty + 39, 15, C.mist, 500, "right");
  pen.text(formatNaira(p.total), 992, ty + 43, 34, C.white, 800, "right");
}

function drawTerms(pen: Pen, terms: string[], y: number) {
  pen.text("TERMS", 56, y + 14, 13, C.grey, 800, "left", 3);
  let ty = y + 38;
  for (const t of terms) ty = pen.para(`•  ${t}`, 56, ty, 968, 13.5, 20, C.grey) + 2;
}
