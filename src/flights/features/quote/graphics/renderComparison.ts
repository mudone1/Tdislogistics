import { AIRLINE_NAMES, airlineInitials, airlineLogo } from "@/flights/lib/airlines";
import { PUBLISHED_PAX_FARE_RULES } from "@/flights/lib/fareRules";
import { cityOf } from "@/flights/lib/airports";
import { formatDuration, formatLongDate, MON } from "@/flights/lib/dates";
import { formatNaira } from "@/flights/lib/money";
import { cheapestPerAirline, type FlightOffer } from "@/flights/features/results/model";
import { paxSummary } from "@/flights/features/search/format";
import { journeyCities, totalPassengers } from "@/flights/features/search/model";
import { priceTrip } from "../pricing";
import { FARE_CHANGE_NOTE, type Comparison } from "../quoteModel";
import { TDIS_BRAND, type Brand } from "../branding/brand";
import { themeFor } from "../branding/theme";
import { brandLogo, ensureFonts, footerBand, GRAPHIC, headerBand, loadImage, makeCanvas, Pen, logoWatermark } from "./canvasKit";
import { CMP, planComparison, type ComparisonPage } from "./comparisonLayout";

// Every airline's cheapest fare on each leg of the search, in one image
// sized to its list (see comparisonLayout.ts). Long lists continue on more
// pages rather than shrinking text below a readable size.

export interface ComparisonRender {
  pages: ComparisonPage[];
}

/** Rows per leg: one per airline, cheapest first. */
function rowsPerLeg(cmp: Comparison): FlightOffer[][] {
  return cmp.legs.map((l) => cheapestPerAirline(l.offers));
}

function notesText(cmp: Comparison): string {
  const r = cmp.request;
  return [
    "Fares are per adult at the time shown and change with availability until ticketed.",
    r.passengers.children || r.passengers.infants ? comparisonPaxNote() : "",
  ].filter(Boolean).join(" ");
}

/** Measures the notes block with the real font (wrapping depends on it). */
function notesHeight(pen: Pen, cmp: Comparison): number {
  return pen.lines(notesText(cmp), 968, 13.5) * 19 + 8 + pen.lines(FARE_CHANGE_NOTE, 968, 14.5, 800) * 19 + 6;
}

/** The page plan for this comparison (call before rendering to know how many pages). */
export async function planComparisonPages(cmp: Comparison, font: string): Promise<ComparisonPage[]> {
  await ensureFonts(font);
  const probe = new Pen(document.createElement("canvas").getContext("2d")!, font, themeFor(TDIS_BRAND.colors), GRAPHIC.H);
  const rows = rowsPerLeg(cmp);
  return planComparison(cmp.legs.map((l, i) => ({ rows: rows[i]!.length, onRequest: l.onRequest.length > 0 })), notesHeight(probe, cmp));
}

/** Draws one page of the options image. Returns the plan used, so callers can render the other pages. */
export async function renderComparison(canvas: HTMLCanvasElement, cmp: Comparison, font: string, brand: Brand = TDIS_BRAND, pageIndex = 0): Promise<ComparisonRender> {
  const pages = await planComparisonPages(cmp, font);
  const page = pages[Math.min(pageIndex, pages.length - 1)]!;
  const logo = await brandLogo(brand);
  const rows = rowsPerLeg(cmp);
  const allAirlines = [...new Set(rows.flat().map((o) => o.airline))];
  const marks = new Map<string, HTMLImageElement | null>();
  await Promise.all(allAirlines.map(async (a) => { const src = airlineLogo(a); marks.set(a, src ? await loadImage(src) : null); }));

  const H = page.height;
  const ctx = makeCanvas(canvas, H);
  const pen = new Pen(ctx, font, themeFor(brand.colors), H);
  const t = pen.t;
  ctx.fillStyle = t.page; ctx.fillRect(0, 0, GRAPHIC.W, H);

  const r = cmp.request;
  const g = cmp.generatedAt;
  const checked = `Fares checked ${g.getDate()} ${MON[g.getMonth()]}, ${String(g.getHours()).padStart(2, "0")}:${String(g.getMinutes()).padStart(2, "0")}`;
  headerBand(pen, brand, logo, CMP.HEADER_H, pages.length > 1 ? `FLIGHT OPTIONS · ${pageIndex + 1} OF ${pages.length}` : "FLIGHT OPTIONS", [paxSummary(r.passengers), checked]);
  const multiCity = r.tripType === "MULTI_CITY";
  const first = cmp.legs[0]?.origin ?? r.origin!, last = multiCity ? cmp.legs.at(-1)?.destination ?? r.destination! : r.destination!;
  pen.text(first, 56, 212, 64, t.onHead, 800);
  const ow = pen.width(first, 64, 800);
  pen.plane(56 + ow + 44, 190, 34, t.onHead);
  pen.text(last, 56 + ow + 88, 212, 64, t.onHead, 800);
  const sub = multiCity
    ? `${journeyCities(r)} · Multi-city`
    : `${cityOf(r.origin!)} to ${cityOf(r.destination!)}${r.tripType === "ROUND_TRIP" ? " · Round trip" : ""}`;
  pen.fit(sub, 1024, 212, 560, 18, t.onHeadSoft, 600, "right");

  const rowH = page.rowH;
  let y = CMP.HEADER_H + CMP.TOP_PAD;
  for (const part of page.legs) {
    const leg = cmp.legs[part.leg]!;
    const list = rows[part.leg]!;
    const shown = list.slice(part.from, part.to);
    const label = (part.continued ? `${leg.label} (continued)` : leg.label).toUpperCase();
    pen.text(label, 56, y + 26, 15, t.label, 800, "left", 3);
    const lw = pen.width(label, 15, 800) + 3 * label.length;
    pen.fit(`${leg.origin} → ${leg.destination}  ·  ${formatLongDate(leg.date)}`, 56 + lw + 18, y + 26, 968 - lw - 18 - 190, 18, t.ink, 700);
    pen.text(totalPassengers(r.passengers) > 1 ? "per adult  ·  total for all" : "per adult", 1024, y + 26, 14, t.grey, 600, "right");
    y += CMP.SECTION_HEAD;
    const boxH = Math.max(shown.length, 1) * rowH;
    pen.rect(56, y, 968, boxH, 20, t.white);
    if (!shown.length) pen.text("No bookable fares found for this date.", 540, y + rowH / 2 + 7, 18, t.grey, 600, "center");
    shown.forEach((o, k) => {
      const ry = y + k * rowH;
      if (k > 0) { ctx.fillStyle = t.line; ctx.fillRect(84, ry, 912, 1.5); }
      drawRow(pen, o, ry, rowH, marks.get(o.airline) ?? null, leg.offers, cmp, part.from + k === 0);
    });
    y += boxH + 10;
    if (part.onRequest) {
      pen.fit(`Also flying this route (fare on request): ${leg.onRequest.map((a) => a.airline).join(", ")}`, 56, y + 18, 968, 14.5, t.grey, 500);
      y += CMP.ONREQ_H;
    }
    y += CMP.SECTION_GAP - 10;
  }

  // Notes sit right under the list (or, on a MIN_H page, just above the footer).
  const noteH = notesHeight(pen, cmp);
  const noteTop = Math.max(y, H - CMP.FOOTER_H - CMP.NOTE_PAD - noteH);
  const after = pen.para(notesText(cmp), 56, noteTop + 18, 968, 13.5, 19, t.grey);
  pen.para(FARE_CHANGE_NOTE, 56, after + 8, 968, 14.5, 19, t.ink, 800);
  footerBand(pen, H - CMP.FOOTER_H, brand);
  logoWatermark(pen, brand, logo, CMP.HEADER_H, H - CMP.FOOTER_H);
  return { pages };
}

function drawRow(pen: Pen, o: FlightOffer, y: number, h: number, mark: HTMLImageElement | null, legOffers: FlightOffer[], cmp: Comparison, cheapest: boolean) {
  const mid = y + h / 2;
  const big = h >= 90;
  pen.airlineMark(mark, airlineInitials(o.airline), 104, mid, big ? 26 : 21);
  const nameSize = big ? 22 : 19;
  pen.fit(o.airline, 142, mid - (big ? 6 : 3), 250, nameSize, pen.t.ink, 800);
  const more = new Set(legOffers.filter((x) => x.airline === o.airline).map((x) => x.departure)).size - 1;
  const sub = [o.flightNumber, o.cabin, more > 0 ? `+${more} more time${more > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
  pen.fit(sub, 142, mid + (big ? 20 : 17), 250, big ? 14 : 13, pen.t.grey, 500);

  pen.text(o.departure, 440, mid + 8, big ? 30 : 25, pen.t.ink, 800, "center");
  pen.text(o.arrival ?? "--:--", 640, mid + 8, big ? 30 : 25, pen.t.ink, 800, "center");
  pen.dashed(494, mid, 586, mid, pen.t.accentLight, 2);
  pen.plane(540, mid, 18, pen.t.accent);
  if (o.durationMinutes) pen.text(formatDuration(o.durationMinutes), 540, mid - 12, 12, pen.t.grey, 600, "center");
  const seats = o.seatsLeft != null && o.seatsLeft <= 4 ? `${o.seatsLeft} seat${o.seatsLeft > 1 ? "s" : ""} left` : "";
  if (seats) pen.text(seats, 540, mid + 24, 12, "#B5452F", 700, "center");

  const priced = priceTrip([{ label: "Leg", offer: o }], cmp.request.passengers);
  const total = priced.total;
  const multi = totalPassengers(cmp.request.passengers) > 1;
  pen.text(formatNaira(o.fare), 992, mid + (multi ? -2 : 8), big ? 28 : 24, cheapest ? pen.t.accent : pen.t.ink, 800, "right");
  if (multi) pen.text(`${formatNaira(total)}${priced.onRequest.length ? " + on request" : ""}`, 992, mid + (big ? 24 : 20), big ? 15 : 13, pen.t.grey, 600, "right");
  if (cheapest) {
    pen.rect(700, mid - 13, 96, 26, 13, "#E6F5ED");
    pen.text("CHEAPEST", 748, mid + 5, 11.5, "#2E8F63", 800, "center", 1);
  }
}

/** Children and infants on the comparison: whose published rule applies; the rest are on request. */
function comparisonPaxNote(): string {
  const rules = Object.entries(PUBLISHED_PAX_FARE_RULES).map(([k, r]) => `${AIRLINE_NAMES[k] ?? k} ${r.childPercent}% / ${r.infantPercent}%`);
  return `Child / infant fares follow each airline's published rule (${rules.join(", ")} of the adult fare); other airlines' child and infant fares are on request and not in the totals.`;
}
