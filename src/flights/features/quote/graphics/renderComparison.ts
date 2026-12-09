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
import { C, ensureFonts, footerBand, GRAPHIC, headerBand, loadImage, makeCanvas, Pen, logoWatermark } from "./canvasKit";

// The whole search in one 1080 × 1350 graphic: every airline's cheapest
// fare on each leg, side by side. Rows shrink to fit; if a round trip has
// more airlines than fit, the rest are counted in a "+N more" line.
const HEADER_H = 250;
const FOOTER_H = 84;
const SECTION_HEAD = 58;
const NOTE_H = 74;
const MIN_ROW = 66;
const MAX_ROW = 112;

export async function renderComparison(canvas: HTMLCanvasElement, cmp: Comparison, font: string): Promise<void> {
  await ensureFonts(font);
  const logo = await loadImage("/images/Tdis_logo.jpeg");
  const rowsPerLeg = cmp.legs.map((l) => cheapestPerAirline(l.offers));
  const allAirlines = [...new Set(rowsPerLeg.flat().map((o) => o.airline))];
  const marks = new Map<string, HTMLImageElement | null>();
  await Promise.all(allAirlines.map(async (a) => { const s = airlineLogo(a); marks.set(a, s ? await loadImage(s) : null); }));

  const ctx = makeCanvas(canvas);
  const pen = new Pen(ctx, font);
  ctx.fillStyle = C.page; ctx.fillRect(0, 0, GRAPHIC.W, GRAPHIC.H);

  const r = cmp.request;
  const g = cmp.generatedAt;
  headerBand(pen, logo, HEADER_H, "FLIGHT OPTIONS", [
    paxSummary(r.passengers),
    `Fares checked ${g.getDate()} ${MON[g.getMonth()]}, ${String(g.getHours()).padStart(2, "0")}:${String(g.getMinutes()).padStart(2, "0")}`,
  ]);
  const multiCity = r.tripType === "MULTI_CITY";
  const first = cmp.legs[0]?.origin ?? r.origin!, last = multiCity ? cmp.legs.at(-1)?.destination ?? r.destination! : r.destination!;
  pen.text(first, 56, 212, 64, C.white, 800);
  const ow = pen.width(first, 64, 800);
  pen.plane(56 + ow + 44, 190, 34, C.goldLight);
  pen.text(last, 56 + ow + 88, 212, 64, C.white, 800);
  const sub = multiCity
    ? `${journeyCities(r)} · Multi-city`
    : `${cityOf(r.origin!)} to ${cityOf(r.destination!)}${r.tripType === "ROUND_TRIP" ? " · Round trip" : ""}`;
  pen.fit(sub, 1024, 212, 560, 18, C.mist, 600, "right");

  // How many rows fit?
  const onRequestLines = cmp.legs.map((l): number => (l.onRequest.length ? 30 : 0));
  const fixed = HEADER_H + FOOTER_H + NOTE_H + cmp.legs.length * (SECTION_HEAD + 24) + onRequestLines.reduce((a, b) => a + b, 0) + 16;
  const space = GRAPHIC.H - fixed;
  const wanted = rowsPerLeg.reduce((s, rows) => s + Math.max(rows.length, 1), 0);
  let rowH = Math.min(MAX_ROW, Math.max(MIN_ROW, Math.floor(space / Math.max(wanted, 1))));
  const capacity = Math.max(1, Math.floor(space / rowH));
  // Share rows between legs, then trim each leg's list to its share.
  const shares = shareRows(rowsPerLeg.map((rows) => Math.max(rows.length, 1)), capacity);
  if (wanted <= capacity) rowH = Math.min(MAX_ROW, Math.floor(space / wanted));

  let y = HEADER_H + 20;
  cmp.legs.forEach((leg, i) => {
    const rows = rowsPerLeg[i]!;
    const shown = rows.slice(0, rows.length > shares[i]! ? shares[i]! - 1 : shares[i]!);
    const hidden = rows.length - shown.length;
    pen.text(leg.label.toUpperCase(), 56, y + 26, 15, C.navy, 800, "left", 3);
    const lw = pen.width(leg.label.toUpperCase(), 15, 800) + 3 * leg.label.length;
    pen.text(`${leg.origin} → ${leg.destination}  ·  ${formatLongDate(leg.date)}`, 56 + lw + 18, y + 26, 18, C.ink, 700);
    pen.text(totalPassengers(r.passengers) > 1 ? "per adult  ·  total for all" : "per adult", 1024, y + 26, 14, C.grey, 600, "right");
    y += SECTION_HEAD - 16;
    const boxH = Math.max(shown.length, 1) * rowH + (hidden ? 34 : 0);
    pen.rect(56, y, 968, boxH, 20, C.white);
    if (!shown.length) {
      pen.text("No bookable fares found for this date.", 540, y + rowH / 2 + 7, 18, C.grey, 600, "center");
    }
    shown.forEach((o, k) => {
      const ry = y + k * rowH;
      if (k > 0) { ctx.fillStyle = C.line; ctx.fillRect(84, ry, 912, 1.5); }
      drawRow(pen, o, ry, rowH, marks.get(o.airline) ?? null, leg.offers, cmp, k === 0);
    });
    if (hidden) pen.text(`+ ${hidden} more airline${hidden > 1 ? "s" : ""} on this date`, 540, y + boxH - 12, 15, C.grey, 600, "center");
    y += boxH + 10;
    if (leg.onRequest.length) {
      pen.fit(`Also flying this route (fare on request): ${leg.onRequest.map((a) => a.airline).join(", ")}`, 56, y + 18, 968, 14.5, C.grey, 500);
      y += 30;
    }
    y += 14;
  });

  const note = [
    "Fares are per adult at the time shown and change with availability until ticketed.",
    r.passengers.children || r.passengers.infants ? comparisonPaxNote() : "",
  ].filter(Boolean).join(" ");
  pen.para(note, 56, GRAPHIC.H - FOOTER_H - NOTE_H + 18, 968, 13.5, 19, C.grey);
  pen.para(FARE_CHANGE_NOTE, 56, GRAPHIC.H - FOOTER_H - 14, 968, 14.5, 19, C.ink, 800);
  footerBand(pen, GRAPHIC.H - FOOTER_H, cmp.contact);
  logoWatermark(pen, logo, HEADER_H, GRAPHIC.H - FOOTER_H);
}

function drawRow(pen: Pen, o: FlightOffer, y: number, h: number, mark: HTMLImageElement | null, legOffers: FlightOffer[], cmp: Comparison, cheapest: boolean) {
  const mid = y + h / 2;
  const big = h >= 90;
  pen.airlineMark(mark, airlineInitials(o.airline), 104, mid, big ? 26 : 21);
  const nameSize = big ? 22 : 19;
  pen.fit(o.airline, 142, mid - (big ? 6 : 3), 250, nameSize, C.ink, 800);
  const more = new Set(legOffers.filter((x) => x.airline === o.airline).map((x) => x.departure)).size - 1;
  const sub = [o.flightNumber, o.cabin, more > 0 ? `+${more} more time${more > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
  pen.fit(sub, 142, mid + (big ? 20 : 17), 250, big ? 14 : 13, C.grey, 500);

  pen.text(o.departure, 440, mid + 8, big ? 30 : 25, C.ink, 800, "center");
  pen.text(o.arrival ?? "--:--", 640, mid + 8, big ? 30 : 25, C.ink, 800, "center");
  pen.dashed(494, mid, 586, mid, C.goldLight, 2);
  pen.plane(540, mid, 18, C.gold);
  if (o.durationMinutes) pen.text(formatDuration(o.durationMinutes), 540, mid - 12, 12, C.grey, 600, "center");
  const seats = o.seatsLeft != null && o.seatsLeft <= 4 ? `${o.seatsLeft} seat${o.seatsLeft > 1 ? "s" : ""} left` : "";
  if (seats) pen.text(seats, 540, mid + 24, 12, "#B5452F", 700, "center");

  const priced = priceTrip([{ label: "Leg", offer: o }], cmp.request.passengers);
  const total = priced.total;
  const multi = totalPassengers(cmp.request.passengers) > 1;
  pen.text(formatNaira(o.fare), 992, mid + (multi ? -2 : 8), big ? 28 : 24, cheapest ? C.gold : C.ink, 800, "right");
  if (multi) pen.text(`${formatNaira(total)}${priced.onRequest.length ? " + on request" : ""}`, 992, mid + (big ? 24 : 20), big ? 15 : 13, C.grey, 600, "right");
  if (cheapest) {
    pen.rect(700, mid - 13, 96, 26, 13, "#E6F5ED");
    pen.text("CHEAPEST", 748, mid + 5, 11.5, "#2E8F63", 800, "center", 1);
  }
}

/** Splits `capacity` rows between legs in proportion to what each needs (min 1 each). */
export function shareRows(needs: number[], capacity: number): number[] {
  const total = needs.reduce((a, b) => a + b, 0);
  if (total <= capacity) return needs;
  const shares = needs.map((n) => Math.max(1, Math.floor((n / total) * capacity)));
  let left = capacity - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % shares.length) {
    if (shares[i]! < needs[i]!) { shares[i]!++; left--; }
    if (shares.every((s, j) => s >= needs[j]!)) break;
  }
  return shares;
}

/** Children and infants on the comparison: whose published rule applies; the rest are on request. */
function comparisonPaxNote(): string {
  const rules = Object.entries(PUBLISHED_PAX_FARE_RULES).map(([k, r]) => `${AIRLINE_NAMES[k] ?? k} ${r.childPercent}% / ${r.infantPercent}%`);
  return `Child / infant fares follow each airline's published rule (${rules.join(", ")} of the adult fare); other airlines' child and infant fares are on request and not in the totals.`;
}
