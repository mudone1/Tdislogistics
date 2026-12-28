import type { Page } from "playwright";
import { airlineCodes, sameAirport } from "../../core/airportCodes";
import { requireSignedIn, readPortalPage, waitForSearchForm } from "./savedSession";
import { CRANE_PORTALS, portalUrl, type CraneAirline } from "../crane/cranePortals";
import { parseClassRow, type ClassRow } from "../crane/craneFares";

/**
 * Air Peace agent portal search (look only: it never picks a flight).
 * Checked live 2026-12-21: New Reservation form -> Availability page.
 */
export const AIRPEACE_SEARCH_URL = "https://book-airpeace.crane.aero/JSF/RezvEntry.xhtml";

export interface AirPeaceQuery {
  from: string; // "LOS"
  to: string; // "ABV"
  dateISO: string; // "2026-12-24"
  /** A return on this day: one search, both ways (the results then hold both). */
  returnISO?: string;
  adults?: number;
  children?: number;
  infants?: number;
  childAlone?: boolean; // set by the search: whether this portal's list has 0 adults
  cabin?: "ECONOMY" | "BUSINESS" | "FIRST";
}

export interface AirPeaceFlight {
  flightNo: string; // "P4-7120"
  from: string;
  to: string;
  stops: number;
  departs: string; // "2026-12-24T06:30"
  arrives: string;
  fare: number; // lowest fare shown for the flight, NGN
  currency: string;
  /** Every fare row of the flight (class, seats, baggage, price), read without opening it. */
  classes?: ClassRow[];
}

/** "24/12/2026 06:30" or "10/01/2027 05:20 PM" -> "2026-12-24T06:30" / "2027-01-10T17:20" */
function isoDateTime(dmy: string, hm: string, ampm?: string): string {
  const [d, m, y] = dmy.split("/");
  let [h, min] = hm.split(":").map(Number) as [number, number];
  if (ampm?.toUpperCase() === "PM" && h < 12) h += 12;
  if (ampm?.toUpperCase() === "AM" && h === 12) h = 0;
  return `${y}-${m}-${d}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Reads the flights from the Availability page's text. Air Peace writes
 * "Stop Count 0 ... 24/12/2026 06:30"; Aero and Arik "Stop count 0 ...
 * 10/01/2027 07:30 AM" (seen 2026-12-21).
 */
export function parseAvailability(text: string): AirPeaceFlight[] {
  const flights: AirPeaceFlight[] = [];
  const re =
    /\b([A-Z]{3})\s*-\s*([A-Z]{3})\s*\n\s*([A-Z0-9]{2}-\d{2,5})\s*\|\s*Stop [Cc]ount\s*(\d+)[^\n]*?\|\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{1,2}:\d{2})(?:\s*([AaPp][Mm]))?\s*-\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{1,2}:\d{2})(?:\s*([AaPp][Mm]))?\s*\n\s*([\d,]+(?:\.\d+)?)\s*([A-Z]{3})/g;
  for (const m of text.matchAll(re)) {
    flights.push({
      from: m[1], to: m[2], flightNo: m[3], stops: Number(m[4]),
      departs: isoDateTime(m[5], m[6], m[7]), arrives: isoDateTime(m[8], m[9], m[10]),
      fare: Number(m[11].replace(/,/g, "")), currency: m[12],
    });
  }
  return flights;
}

export function noFlightsMessage(text: string): string | null {
  const m = text.match(/[^\n]*(?:no (?:flights?|availability)|not available|could not be found)[^\n]*/i);
  return m ? m[0].trim() : null;
}

/** Fills the New Reservation form through the page's own widgets and reads the results. */
export async function searchAirPeace(page: Page, q: AirPeaceQuery, airline: CraneAirline = "AIRPEACE"): Promise<AirPeaceFlight[]> {
  const { name } = CRANE_PORTALS[airline];
  await page.goto(portalUrl(airline, "JSF/RezvEntry.xhtml"), { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForSearchForm(page);
  requireSignedIn(await readPortalPage(page), name);

  // The trip type is a styled circle (iCheck) that the portal remembers from
  // the last search: click it as a person does.
  const trip = q.returnISO ? "Round Trip" : "One Way";
  const circle = page.locator("#tripTypeArea .tripType-container").filter({ hasText: trip }).locator("ins.iCheck-helper").first();
  const want = q.returnISO ? "ROUND_TRIP" : "ONE_WAY";
  if (await circle.count()) await circle.click();
  else await page.evaluate((v) => (window as unknown as { jQuery: any }).jQuery(`input[name=tripType][value=${v}]`).prop("checked", true).trigger("change"), want);
  const tripSet = await page.evaluate(() => (document.querySelector("input[name=tripType]:checked") as HTMLInputElement | null)?.value ?? null);
  // A portal without these circles is one-way already; a return must be set.
  if (tripSet !== want && (q.returnISO || tripSet !== null)) throw new Error(`${name}'s search page didn't take "${trip}", so I stopped.`);

  const dmy = (iso: string) => iso.split("-").reverse().join("/");
  const [y, m, d] = q.dateISO.split("-");
  const set = await page.evaluate(
    async ({ q, froms, tos, date, back }) => {
      const $ = (window as unknown as { jQuery: any }).jQuery;
      // An airport with two codes (Anambra: ANA, CHE): the one in this portal's list.
      const deps = Array.from(document.querySelectorAll<HTMLOptionElement>("#depPort option"), (o) => o.value);
      $("#depPort").selectpicker("val", froms.find((c) => deps.includes(c)) ?? q.from).trigger("change");
      await new Promise((r) => setTimeout(r, 1500)); // the To list is rebuilt for the chosen From
      const arrs = Array.from(document.querySelectorAll<HTMLOptionElement>("#arrPort option"), (o) => o.value);
      $("#arrPort").selectpicker("val", tos.find((c) => arrs.includes(c)) ?? q.to).trigger("change");
      $("#cabinClass").selectpicker("val", q.cabin ?? "ECONOMY").trigger("change");
      for (const [id, n] of [["#adult", q.adults ?? 1], ["#child", q.children ?? 0], ["#infant", q.infants ?? 0]] as const) {
        $(id).selectpicker("val", String(n)).trigger("change");
      }
      const picker = $("#departureDate").data("daterangepicker");
      if (picker) { picker.setStartDate(date); picker.setEndDate(date); }
      $("#departureDate").val(date).trigger("change");
      if (back) {
        const r = $("#returnDate").data("daterangepicker");
        if (r) { r.setStartDate(back); r.setEndDate(back); }
        $("#returnDate").val(back).trigger("change");
      }
      const adults = document.querySelector<HTMLSelectElement>("#adult");
      const noAdult = adults ? Array.from(adults.options).some((o) => o.value === "0") : null;
      return { noAdult, adults: String($("#adult").val() ?? ""), from: $("#depPort").val(), to: $("#arrPort").val(), date: $("#departureDate").val(), back: back ? $("#returnDate").val() : null };
    },
    { q, froms: airlineCodes(q.from), tos: airlineCodes(q.to), date: `${d}/${m}/${y}`, back: q.returnISO ? dmy(q.returnISO) : null }
  );
  if (set.noAdult !== null) q.childAlone = set.noAdult;
  // A child on their own is never searched, or booked, as an adult.
  if (q.adults === 0 && set.adults !== "0") throw new Error(`${name}'s search page doesn't take a booking without an adult, so I stopped. Please book the child by hand.`);
  if (q.returnISO && set.back !== dmy(q.returnISO)) throw new Error(`${name}'s search page didn't take the return date, so I stopped.`);
  if (!sameAirport(q.from, String(set.from ?? "")) || !sameAirport(q.to, String(set.to ?? ""))) {
    throw new Error(`${name} doesn't offer ${q.from} to ${q.to} in its search list.`);
  }

  await Promise.all([
    page.waitForURL(/Availability\.xhtml/, { timeout: 45000 }).catch(() => {}),
    // The 45s wait above is the limit: the click itself must not also wait
    // for the next page, or a slow Crane site fails it at 30s (Arik, TDIS,
    // 2026-12-23 13:12: "waiting for scheduled navigations to finish").
    page.locator("input.form__search_submit").click({ noWaitAfter: true }),
  ]);
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  requireSignedIn(await readPortalPage(page), name);

  const flights = await readAvailability(page, q);
  if (flights.length === 0 && !/Availability\.xhtml/.test(page.url())) {
    const text = await page.locator("body").innerText();
    throw new Error(`${name} didn't show results. ${noFlightsMessage(text) ?? "The search page stayed open."}`);
  }
  if (flights.length === 0) {
    // Whether the page really had none, or had some this couldn't read (TDIS, 2026-12-23: Air Peace ABV-GMO).
    const text = await page.locator("body").innerText().catch(() => "");
    const blocks = await page.locator(".flight").count().catch(() => -1);
    console.log(`[crane-search] ${name} ${q.from}-${q.to} ${q.dateISO}: no flights read; ${blocks} on the page, ${parseAvailability(text).length} readable on any day; it says: ${(noFlightsMessage(text) ?? "nothing about it").slice(0, 200)}`);
  }
  return flights;
}

/** The flights on the Availability page for this route and day (and the way back), each with its fare rows. */
export async function readAvailability(page: Page, q: { from: string; to: string; dateISO: string; returnISO?: string }): Promise<AirPeaceFlight[]> {
  const text = (await page.locator("body").innerText()).replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n");
  // Only this search's route and day (the page could show another search of the same session).
  // Named as asked, whichever code the portal shows for it.
  const asked = (code: string) => [q.from, q.to].find((c) => sameAirport(c, code)) ?? code;
  const all = parseAvailability(text).map((f) => ({ ...f, from: asked(f.from), to: asked(f.to) }));
  const flights = all.filter((f) => f.from === q.from && f.to === q.to && f.departs.startsWith(q.dateISO));
  // A return search: the way back too, after the way out.
  if (q.returnISO) flights.push(...all.filter((f) => f.from === q.to && f.to === q.from && f.departs.startsWith(q.returnISO!)));
  // The fare rows are in the page already, folded away (seen 2026-12-22): read them all at once.
  const rows = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll(".flight")).map((b) => ({
        head: (b.textContent ?? "").replace(/\s+/g, " ").slice(0, 120),
        rows: Array.from(b.querySelectorAll(".flight-detail-row")).map((r) => (r.textContent ?? "").replace(/\s+/g, " ")),
      }))
    )
    .catch(() => [] as { head: string; rows: string[] }[]);
  for (const block of rows) {
    const m = /([A-Z]{3})\s*-\s*([A-Z]{3})\s+([A-Z0-9]{2}-\d{2,5})\s*\|/.exec(block.head);
    if (!m) continue;
    const f = flights.find((x) => x.from === asked(m[1]) && x.to === asked(m[2]) && x.flightNo === m[3]);
    if (f && !f.classes) f.classes = block.rows.map(parseClassRow).filter((r): r is ClassRow => r != null);
  }
  return flights;
}
