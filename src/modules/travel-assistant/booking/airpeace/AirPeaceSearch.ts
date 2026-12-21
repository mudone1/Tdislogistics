import type { Page } from "playwright";
import { requireSignedIn, readPortalPage } from "./savedSession";
import { CRANE_PORTALS, portalUrl, type CraneAirline } from "../crane/cranePortals";

/**
 * Air Peace agent portal search (look only: it never picks a flight).
 * Checked live 2026-12-21: New Reservation form -> Availability page.
 */
export const AIRPEACE_SEARCH_URL = "https://book-airpeace.crane.aero/JSF/RezvEntry.xhtml";

export interface AirPeaceQuery {
  from: string; // "LOS"
  to: string; // "ABV"
  dateISO: string; // "2026-12-24"
  adults?: number;
  children?: number;
  infants?: number;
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
}

/** "24/12/2026 06:30" -> "2026-12-24T06:30" */
function isoDateTime(dmy: string, hm: string): string {
  const [d, m, y] = dmy.split("/");
  return `${y}-${m}-${d}T${hm}`;
}

/** Reads the flights from the Availability page's text. */
export function parseAvailability(text: string): AirPeaceFlight[] {
  const flights: AirPeaceFlight[] = [];
  const re =
    /\b([A-Z]{3})\s*-\s*([A-Z]{3})\s*\n\s*([A-Z0-9]{2}-\d{2,5})\s*\|\s*Stop Count\s*(\d+)[^\n]*?\|\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})\s*-\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})\s*\n\s*([\d,]+(?:\.\d+)?)\s*([A-Z]{3})/g;
  for (const m of text.matchAll(re)) {
    flights.push({
      from: m[1], to: m[2], flightNo: m[3], stops: Number(m[4]),
      departs: isoDateTime(m[5], m[6]), arrives: isoDateTime(m[7], m[8]),
      fare: Number(m[9].replace(/,/g, "")), currency: m[10],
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
  await page.waitForSelector("#depPort", { state: "attached", timeout: 20000 }).catch(() => {});
  requireSignedIn(await readPortalPage(page));

  const [y, m, d] = q.dateISO.split("-");
  const set = await page.evaluate(
    async ({ q, date }) => {
      const $ = (window as unknown as { jQuery: any }).jQuery;
      $("input[name=tripType][value=ONE_WAY]").prop("checked", true).trigger("change");
      $("#depPort").selectpicker("val", q.from).trigger("change");
      await new Promise((r) => setTimeout(r, 1500)); // the To list is rebuilt for the chosen From
      $("#arrPort").selectpicker("val", q.to).trigger("change");
      $("#cabinClass").selectpicker("val", q.cabin ?? "ECONOMY").trigger("change");
      for (const [id, n] of [["#adult", q.adults ?? 1], ["#child", q.children ?? 0], ["#infant", q.infants ?? 0]] as const) {
        $(id).selectpicker("val", String(n)).trigger("change");
      }
      const picker = $("#departureDate").data("daterangepicker");
      if (picker) { picker.setStartDate(date); picker.setEndDate(date); }
      $("#departureDate").val(date).trigger("change");
      return { from: $("#depPort").val(), to: $("#arrPort").val(), date: $("#departureDate").val() };
    },
    { q, date: `${d}/${m}/${y}` }
  );
  if (set.from !== q.from || set.to !== q.to) {
    throw new Error(`${name} doesn't offer ${q.from} to ${q.to} in its search list.`);
  }

  await Promise.all([
    page.waitForURL(/Availability\.xhtml/, { timeout: 45000 }).catch(() => {}),
    page.locator("input.form__search_submit").click(),
  ]);
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  requireSignedIn(await readPortalPage(page));

  const text = (await page.locator("body").innerText()).replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n");
  // Only this search's route and day (the page could show another search of the same session).
  const flights = parseAvailability(text).filter((f) => f.from === q.from && f.to === q.to && f.departs.startsWith(q.dateISO));
  if (flights.length === 0 && !/Availability\.xhtml/.test(page.url())) {
    throw new Error(`${name} didn't show results. ${noFlightsMessage(text) ?? "The search page stayed open."}`);
  }
  return flights;
}
