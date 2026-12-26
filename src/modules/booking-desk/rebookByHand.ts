import { isAbroad } from "../travel-assistant/core/nigerianAirports";
import { isBusinessRow } from "../travel-assistant/booking/crane/craneFares";
import type { CraneAirline } from "../travel-assistant/booking/crane/cranePortals";

/**
 * "rebook" on a ticket staff booked by hand (TDIS, 2026-12-26): the names,
 * titles and contacts come from the PNR on the airline's site, the flight from
 * there too or, once it is gone from the PNR, from the tagged ticket picture.
 * Never guessed: what can't be read is asked for.
 */
export interface TableOnPage {
  headers: string[];
  rows: string[][]; // a cell's text, or the value of the box in it
}

export interface PnrPassenger {
  title: string | null;
  firstName: string;
  lastName: string;
  type?: "CHILD" | "INFANT";
  dateOfBirth?: string;
}

export interface PnrFlight {
  from: string;
  to: string;
  date: string | null;
  time: string | null;
  cls?: string | null; // "K"
  baggageKg?: number | null;
}

/** What the PNR showed. until: a hold that is still valid, till when. */
export interface PnrOnSite {
  state: "ready" | "on_hold" | "issued";
  until: string | null;
  passengers: PnrPassenger[];
  phone: string | null;
  email: string | null;
  flights: PnrFlight[];
}

const CRANE = new Set(["AIRPEACE", "AERO", "IBOM", "ARIK"]);
const VARS = new Set(["UNITED", "ENUGU", "RANO", "XEJET"]);
/** The airlines a hand-made booking can be rebooked on. */
export const canReadPnr = (airline: string | null | undefined): airline is string => !!airline && (CRANE.has(airline) || VARS.has(airline));

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const two = (n: string | number) => String(n).padStart(2, "0");

/** "01/08/1980", "01 Aug 1980", "01-Aug-2020" → "1980-08-01"; else null. */
export function isoDay(raw: string): string | null {
  const n = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(raw);
  if (n) return `${n[3]}-${two(n[2]!)}-${two(n[1]!)}`;
  const w = /\b(\d{1,2})[\s-]*([A-Za-z]{3})[A-Za-z]*[\s-]*(\d{4})\b/.exec(raw);
  const month = w ? MONTHS.indexOf(w[2]!.toLowerCase()) : -1;
  return w && month >= 0 ? `${w[3]}-${two(month + 1)}-${two(w[1]!)}` : null;
}

function titleOf(raw: string): string | null {
  const t = raw.replace(/[^A-Za-z]/g, "").toLowerCase();
  return ({ mr: "Mr", mrs: "Mrs", ms: "Ms", miss: "Miss", mstr: "Master", master: "Master", dr: "Dr" } as Record<string, string>)[t] ?? null;
}

const words = (s: string) => s.replace(/[^A-Za-z' -]/g, " ").replace(/\s+/g, " ").trim();

/** The passengers' table: Crane "Surname / Name / G / Birth date / Pax Type", VARS "Title / First Name / Surname / Pax Type / Age". */
export function passengersOnPage(tables: TableOnPage[]): PnrPassenger[] {
  for (const t of tables) {
    const at = (re: RegExp) => t.headers.findIndex((h) => re.test(h.trim()));
    const last = at(/^(?:surname|last name)$/i);
    const first = at(/^(?:name|first name)$/i);
    if (last < 0 || first < 0) continue;
    const title = at(/^(?:g|title)$/i);
    const born = at(/^(?:birth ?date|date of birth|dob)$/i);
    const kind = at(/^pax ?type$/i);
    const people = t.rows
      .filter((r) => r.length === t.headers.length && words(r[last]!) && words(r[first]!))
      .map((r) => {
        const type = kind >= 0 ? (/inf/i.test(r[kind]!) ? "INFANT" : /ch(?:il)?d/i.test(r[kind]!) ? "CHILD" : undefined) : undefined;
        const dob = born >= 0 ? isoDay(r[born]!) : null;
        return { title: title >= 0 ? titleOf(r[title]!) : null, firstName: words(r[first]!), lastName: words(r[last]!), ...(type ? { type: type as "CHILD" | "INFANT" } : {}), ...(dob ? { dateOfBirth: dob } : {}) };
      });
    if (people.length) return people;
  }
  return [];
}

/** "(00) 234 803 000 0000", "+2348030000000" → "08030000000". Null when it isn't a phone number. */
export function phoneOnPage(raw: string): string | null {
  const digits = raw.replace(/\D/g, "").replace(/^00/, "");
  const local = digits.replace(/^234(?=[789]\d{9}$)/, "0");
  if (/^0[789][01]\d{8}$/.test(local)) return local;
  return digits.length >= 9 && digits.length <= 15 ? `+${digits}` : null;
}

const EMAIL = /[A-Za-z0-9_%+'-][A-Za-z0-9._%+'-]*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/;

/** Crane: "Telephone: ..." and "Email: ..." on the booking. VARS: the Contacts table. */
export function contactsOnPage(text: string, tables: TableOnPage[]): { phone: string | null; email: string | null } {
  for (const t of tables) {
    const type = t.headers.findIndex((h) => /^type$/i.test(h.trim()));
    const details = t.headers.findIndex((h) => /^details$/i.test(h.trim()));
    if (type < 0 || details < 0) continue;
    const rows = t.rows.filter((r) => r.length === t.headers.length && r[details]!.trim());
    const mail = rows.find((r) => /e-?mail/i.test(r[type]!));
    const phone = rows.find((r) => /mobile/i.test(r[type]!)) ?? rows.find((r) => /phone/i.test(r[type]!));
    return { phone: phone ? phoneOnPage(phone[details]!) : null, email: mail ? (EMAIL.exec(mail[details]!)?.[0]?.toLowerCase() ?? null) : null };
  }
  const phone = /(?:Telephone|Phone|Mobile)\s*:\s*([+()\d][()\d \t-]{7,24})/i.exec(text)?.[1];
  const email = new RegExp(`E-?mail\\s*:\\s*(${EMAIL.source})`, "i").exec(text)?.[1];
  return { phone: phone ? phoneOnPage(phone) : null, email: email?.toLowerCase() ?? null };
}

/** VARS "Flights": UN0544 | ABV - CHE | 11:30 Sun, 27 Dec 2026 | ... | K | Confirmed. */
export function varsFlightsOnPage(tables: TableOnPage[]): (PnrFlight & { status: string })[] {
  for (const t of tables) {
    const at = (re: RegExp) => t.headers.findIndex((h) => re.test(h.trim()));
    const route = at(/^route$/i);
    const departs = at(/^departs$/i);
    if (route < 0 || departs < 0) continue;
    const cls = at(/^class$/i);
    const status = at(/^flight status$/i);
    return t.rows.flatMap((r) => {
      const m = /^\s*([A-Z]{3})\s*-\s*([A-Z]{3})\s*$/.exec(r[route] ?? "");
      if (!m) return [];
      const time = /\b(\d{1,2}):(\d{2})\b/.exec(r[departs] ?? "");
      return [{ from: m[1]!, to: m[2]!, date: isoDay(r[departs] ?? ""), time: time ? `${two(time[1]!)}:${time[2]}` : null, cls: cls >= 0 ? (/^[A-Z]$/.exec((r[cls] ?? "").trim())?.[0] ?? null) : null, status: status >= 0 ? (r[status] ?? "").trim() : "" }];
    });
  }
  return [];
}

/**
 * VARS: paid, still on hold, or expired. "This booking is on a ticket time
 * limit which expires 26-Dec-2026 13:32" (Lagos time) only shows while unpaid.
 */
export function varsState(text: string, flights: { status: string }[], now = new Date()): { state: PnrOnSite["state"]; until: string | null } {
  const m = /(?:expires|held until)\s+(\d{1,2})-?([A-Za-z]{3})-?(\d{2,4})\s+(\d{1,2}):(\d{2})/i.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) : -1;
  if (m && month >= 0) {
    const until = new Date(Date.UTC(m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]), month, Number(m[1]), Number(m[4]) - 1, Number(m[5])));
    return until > now ? { state: "on_hold", until: until.toISOString() } : { state: "ready", until: null };
  }
  return { state: flights.some((f) => /confirm|ticketed|flown|checked/i.test(f.status)) ? "issued" : "ready", until: null };
}

export type Cabin = "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";

/** The cabin a flight was in, or null: asked for. United, Enugu, Rano and XeJet show only a letter, and which cabin each stands for isn't known. */
export function cabinOf(airline: string, f: PnrFlight): Cabin | null {
  if (!f.cls) return null;
  if (CRANE.has(airline)) {
    const row = { cls: f.cls, basis: "", seats: 0, price: 0, priceText: "", baggageKg: f.baggageKg ?? null };
    return isBusinessRow(row, airline as CraneAirline, isAbroad(f.from, f.to)) ? "BUSINESS" : "ECONOMY";
  }
  return null;
}

export interface HandRequest {
  airline: string;
  origin: string;
  destination: string;
  date: string;
  time: string;
  returnDate: string | null;
  returnTime: string | null;
  cabin: Cabin;
  returnCabin: Cabin | null;
  passengers: PnrPassenger[];
  phone: string;
  email: string;
}

export type HandAnswer =
  | { status: "ready"; request: HandRequest; samePnr: boolean }
  | { status: "valid"; until: string | null }
  | { status: "issued" | "departed" | "cabin" }
  | { status: "need"; missing: string[] };

/** Each flight once: the picture repeats them for every passenger. */
export function eachFlightOnce(flights: PnrFlight[]): PnrFlight[] {
  return [...new Map(flights.map((f) => [`${f.from}${f.to}${f.date}${f.time}`, f])).values()];
}

/** Someone on the PNR has a surname that is on the ticket picture: a misread PNR never books a stranger's trip. */
export function onTicket(site: PnrPassenger[], surnames: string[]): boolean {
  const key = (s: string) => s.replace(/[^A-Za-z]/g, "").toLowerCase();
  const wanted = surnames.map(key).filter(Boolean);
  return site.some((p) => wanted.includes(key(p.lastName)));
}

export function handRequest(airline: string, site: PnrOnSite, picture: PnrFlight[], cabinAsked: Cabin | null, now = new Date()): HandAnswer {
  if (site.state === "issued") return { status: "issued" };
  if (site.state === "on_hold") return { status: "valid", until: site.until };
  const today = new Date(now.getTime() + 3600_000).toISOString().slice(0, 10);
  const flights = eachFlightOnce(site.flights.length ? site.flights : picture).map((f) => {
    // VARS pictures show no year ("27 Dec"): the next such day.
    if (!VARS.has(airline) || site.flights.length || !f.date) return f;
    const next = [today.slice(0, 4), String(Number(today.slice(0, 4)) + 1)].map((y) => `${y}${f.date!.slice(4)}`).find((d) => d >= today);
    return { ...f, date: next ?? f.date };
  });
  const missing: string[] = [];
  const [out, back] = flights;
  if (!out) missing.push("the flight");
  else if (flights.length > 2 || (back && (back.from !== out.to || back.to !== out.from))) missing.push("one flight, or a flight and its return (this ticket has other journeys)");
  else for (const [f, which] of [[out, ""], [back, "return "]] as const) if (f) {
    if (!f.date) missing.push(`${which}travel date`);
    if (!f.time) missing.push(`${which}flight time`);
  }
  if (!site.passengers.length) missing.push("passenger names");
  for (const p of site.passengers) {
    if (!p.title) missing.push(`title for ${p.firstName} ${p.lastName}`);
    if (p.type && !p.dateOfBirth) missing.push(`date of birth for ${p.firstName} ${p.lastName}`);
  }
  if (!site.phone) missing.push("phone number");
  if (!site.email) missing.push("email address");
  if (missing.length) return { status: "need", missing };
  if (Date.parse(`${out!.date}T${out!.time}:00+01:00`) <= now.getTime()) return { status: "departed" };
  const cabin = cabinAsked ?? cabinOf(airline, out!);
  const returnCabin = back ? (cabinAsked ?? cabinOf(airline, back)) : null;
  if (!cabin || (back && !returnCabin)) return { status: "cabin" };
  return {
    status: "ready",
    samePnr: CRANE.has(airline) && !back,
    request: {
      airline,
      origin: out!.from,
      destination: out!.to,
      date: out!.date!,
      time: out!.time!,
      returnDate: back?.date ?? null,
      returnTime: back?.time ?? null,
      cabin,
      returnCabin,
      passengers: [...site.passengers].sort((a, b) => (a.type ? 1 : 0) - (b.type ? 1 : 0)),
      phone: site.phone!,
      email: site.email!,
    },
  };
}
