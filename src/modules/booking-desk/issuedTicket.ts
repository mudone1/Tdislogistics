import { prisma } from "@/lib/prisma";
import { visionJsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

// Issued tickets posted in any chat. Staff issue the ticket on the airline
// portal and post its screenshot, often in the customer's group when the hold
// was made in the ticketers group (TDIS, 2026-12-25); the bot reads the PNR
// and, when it matches a hold the booking desk made in any chat, records the ticket as issued with the
// amount, the passenger names and the group. Tickets the desk didn't book
// (manual bookings, manual rebooks of an expired hold) are ignored.

export interface IssuedTicket {
  pnr: string;
  passengers: string[];
  amount: number | null;
  currency: string | null;
  /** Which airline's ticket, when the model could tell. */
  airline?: TicketAirline;
  /** Each passenger's surname, when the model could tell (used for reschedule mails). */
  surnames?: string[];
  /** The flights on the ticket (used for "R ... same route, same time"). */
  flights?: TicketFlight[];
  /** The 13-digit ticket numbers (Air Peace, Aero, Ibom, Arik). */
  ticketNumbers?: string[];
}

export interface TicketFlight {
  from: string; // airport code
  to: string;
  date: string | null; // YYYY-MM-DD
  time: string | null; // HH:MM departure
  cls?: string; // "K": the class letter, when printed
  baggageKg?: number;
}

export const TICKET_AIRLINES = ["VALUEJET", "UNITED", "ENUGU", "XEJET", "RANO", "AIRPEACE", "AERO", "IBOM", "ARIK"] as const;
export type TicketAirline = (typeof TICKET_AIRLINES)[number];

/** The code printed on the ticket ("P4 7130", "LOS P4 ABV") says which airline it is. */
const AIRLINE_BY_CODE: Record<string, TicketAirline> = { P4: "AIRPEACE", N2: "AERO", QI: "IBOM", W3: "ARIK", UN: "UNITED", VK: "VALUEJET" };
export function airlineOfCode(raw: unknown): TicketAirline | undefined {
  const m = /^\s*([A-Z0-9]{2})(?:[\s-]*\d{2,5})?\s*$/i.exec(String(raw ?? ""));
  return m ? AIRLINE_BY_CODE[m[1]!.toUpperCase()] : undefined;
}

// What an issued ticket looks like, from the screenshots staff send:
// - United, Enugu Air, XeJet, Rano Air (one portal, different colours):
//   "Manage My Booking" with the PNR top left and right, the passenger
//   list, and a "Payment Summary" whose "Invoice" line ends with the price
//   ("231000 NGN"). A hold that isn't paid shows "Pay Now" and no invoice.
// - ValueJet, style 1: "SUCCESSFUL TRANSACTION", the PNR in large letters,
//   "ISSUANCE STATUS Issued", passengers, "TRANSACTION TOTAL NGN 262,500.00".
// - ValueJet, style 2: "Your E-ticket Receipt and Flight Itinerary" with
//   PASSENGER NAME, TICKET NUMBER, BOOKING REF (the PNR) and "Total
//   NGN542000.00" under FARE INFORMATION.
// - Air Peace, Aero, Ibom, Arik (one portal, TDIS 2026-12-23): the same page
//   as the hold, "NAME | MR | Adult | 1M33FF" over the flight, with a 13-digit
//   ticket number in a box under it once it is paid. No number: still a hold.
//   Each passenger has their own block, number and TOTAL.
const PROMPT = `You are looking at a screenshot from a Nigerian airline agent portal. Decide whether it shows an ISSUED (paid) airline ticket, and read it.

Counts as ISSUED:
- A "Manage My Booking" page (United Nigeria, Enugu Air, XeJet, Rano Air) that has a "Payment Summary" with an "Invoice" line ending in a price such as "231000 NGN".
- A ValueJet "SUCCESSFUL TRANSACTION" page with "ISSUANCE STATUS Issued" and a "TRANSACTION TOTAL".
- A ValueJet "E-ticket Receipt and Flight Itinerary" with a TICKET NUMBER, a BOOKING REF and a Total under FARE INFORMATION.
- An Air Peace, Aero, Ibom Air or Arik Air "Flight Detail" page with a 13-digit ticket number (such as "7102409259208") in a box under a passenger's flight. The PNR is the last part of the passenger's blue bar ("NAME | MR | Adult | 1M33FF"). Without a ticket number it is still on hold, but read every detail on it all the same.
NOT issued: a booking still on hold (for example a page with a "Pay Now" button and no invoice), a flight search, a quote, a bank receipt, anything else.

Reply with JSON only:
{"issued": true|false, "airline": "VALUEJET" | "UNITED" | "ENUGU" | "XEJET" | "RANO" | "AIRPEACE" | "AERO" | "IBOM" | "ARIK" | null (from the logo/name on the page), "airlineCode": "the 2-character airline code printed under AIRLINE CODE, before the flight number, or between the cities in Fare Construction (P4 in 'LOS P4 ABV'; P4, N2, QI, W3, UN, VK...), or null", "pnr": "the 6-character booking reference / PNR (letters and digits), or null", "passengers": ["each passenger name as printed"], "amount": the final total price as a plain number with no commas (e.g. 231000 or 185000.01), or null, "currency": "NGN" or the currency shown, or null, "surnames": ["each passenger's SURNAME (family name) only, in capitals"], "ticketNumbers": ["each 13-digit ticket number exactly as printed; never a phone number, never a guess"], "totals": [on an Air Peace, Aero, Ibom Air or Arik Air page only, each passenger's own TOTAL as a plain number, one per passenger], "flights": [{"from": "3-letter airport code", "to": "3-letter airport code", "date": "YYYY-MM-DD", "time": "HH:MM departure, 24-hour", "class": "the single letter under Rez Class for this flight, or null", "baggageKg": the Baggage Allowance in KG as a number, or null}]}

The amount is the last/total price on the ticket: the Invoice line amount, the TRANSACTION TOTAL, or the FARE INFORMATION Total — never the fare or tax alone.`;

/** Air Peace, Aero, Ibom and Arik: paid once the page shows a ticket number (TDIS, 2026-12-23). */
const PAID_BY_TICKET_NUMBER = new Set<TicketAirline>(["AIRPEACE", "AERO", "IBOM", "ARIK"]);

/** The 13-digit ticket numbers, each once. A phone number written 234... has 13 digits too, and isn't one. */
export function ticketNumbersOf(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const numbers = list
    .map((v) => String(v ?? "").trim())
    .filter((v) => /^\d{3}[\s-]?\d{10}$/.test(v))
    .map((v) => v.replace(/\D/g, ""))
    .filter((v) => !v.startsWith("234"));
  return Array.from(new Set(numbers));
}

/** Normalises the model's JSON. Returns null when it isn't an issued ticket with a readable PNR. */
/** anyStatus: read a booking still on hold too (for "R" / "open tkt", which only need the PNR and flights). */
export function parseIssuedTicketJson(raw: string, opts: { anyStatus?: boolean } = {}): IssuedTicket | null {
  let data: Record<string, unknown>;
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    data = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const airline = airlineOfCode(data.airlineCode) ?? TICKET_AIRLINES.find((a) => a === String(data.airline ?? "").toUpperCase().replace(/[^A-Z]/g, ""));
  const byNumber = !!airline && PAID_BY_TICKET_NUMBER.has(airline);
  const tickets = ticketNumbersOf(data.ticketNumbers);
  const issued = byNumber ? tickets.length > 0 : data.issued === true;
  if (!issued && !opts.anyStatus) return null;
  const pnr = String(data.pnr ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{5,8}$/.test(pnr) || !/[A-Z]/.test(pnr)) return null;
  const passengers = Array.isArray(data.passengers)
    ? data.passengers.map((p) => String(p ?? "").replace(/\s+/g, " ").trim()).filter(Boolean)
    : [];
  let amount: number | null = null;
  if (typeof data.amount === "number" && Number.isFinite(data.amount)) amount = data.amount;
  else if (typeof data.amount === "string") {
    const n = Number(data.amount.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(n) && n > 0) amount = n;
  }
  // One TOTAL per passenger: the ticket's price is all of them. When some
  // couldn't be read there is no price, rather than one passenger's.
  // A rescheduled ticket shows two numbers for one passenger: the old one in
  // the bar and the new one in the box (1M340A, 2026-12-23), so people are counted.
  const people = passengers.length || tickets.length;
  if (byNumber && people > 1) {
    const totals = (Array.isArray(data.totals) ? data.totals : []).map((t) => Number(String(t ?? "").replace(/[^0-9.]/g, ""))).filter((t) => Number.isFinite(t) && t > 0);
    amount = totals.length === people ? Math.round(totals.reduce((sum, t) => sum + t, 0) * 100) / 100 : null;
  }
  if (amount != null && amount <= 0) amount = null;
  const currency = typeof data.currency === "string" && data.currency.trim() ? data.currency.trim().toUpperCase().slice(0, 3) : null;
  const surnames = Array.isArray(data.surnames)
    ? data.surnames.map((s) => String(s ?? "").replace(/[^A-Za-z' -]/g, "").trim().toUpperCase()).filter(Boolean)
    : [];
  const flights = Array.isArray(data.flights)
    ? data.flights
        .map((f) => {
          const o = (f ?? {}) as Record<string, unknown>;
          const code = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null);
          const from = code(o.from);
          const to = code(o.to);
          const date = typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : null;
          const time = typeof o.time === "string" && /^\d{1,2}:\d{2}$/.test(o.time.trim()) ? o.time.trim().padStart(5, "0") : null;
          const cls = typeof o.class === "string" && /^[A-Za-z]$/.test(o.class.trim()) ? o.class.trim().toUpperCase() : null;
          const kg = Number(String(o.baggageKg ?? "").replace(/[^0-9]/g, ""));
          return from && to ? { from, to, date, time, ...(cls ? { cls } : {}), ...(kg > 0 && kg < 100 ? { baggageKg: kg } : {}) } : null;
        })
        .filter((f): f is TicketFlight => !!f)
    : [];
  return {
    pnr,
    passengers,
    amount,
    currency,
    ...(airline ? { airline } : {}),
    ...(surnames.length ? { surnames } : {}),
    ...(flights.length ? { flights } : {}),
    ...(byNumber && tickets.length ? { ticketNumbers: tickets } : {}),
  };
}

/** The airline of a booking the bot made, by PNR (any status), or null. */
export async function airlineOfPnr(pnr: string): Promise<string | null> {
  const job = await prisma.bookingJob.findFirst({ where: { pnr: pnr.toUpperCase() }, orderBy: { createdAt: "desc" }, select: { airline: true } });
  return job?.airline ?? null;
}

export async function readIssuedTicket(imageDataUrl: string, opts: { anyStatus?: boolean } = {}): Promise<IssuedTicket | null> {
  return parseIssuedTicketJson(await visionJsonCompletion(PROMPT, [imageDataUrl]), opts);
}

const DESK = "booking-desk:";
// How long after the hold a posted ticket is still checked for it. Holds
// last a day or two; this leaves room for a late issue.
const WATCH_DAYS = 14;
// A ticket just issued: its second picture (another passenger, or the same
// page again) is still read, so deleting one of two isn't taken for a void.
const AFTER_ISSUE_MS = 30 * 60_000;

/** True when the bot booked something on hold, in any chat, that isn't issued yet. */
export async function deskHasOpenBookings(): Promise<boolean> {
  const count = await prisma.bookingJob.count({
    where: {
      createdBy: { startsWith: DESK },
      status: "SUCCESS",
      pnr: { not: null },
      OR: [{ ticketStatus: { not: "ISSUED" } }, { issuedAt: { gte: new Date(Date.now() - AFTER_ISSUE_MS) } }],
      createdAt: { gte: new Date(Date.now() - WATCH_DAYS * 86_400_000) },
    },
  });
  return count > 0;
}

export type RecordResult =
  | { status: "recorded"; jobId: string; pnr: string }
  | { status: "already"; jobId: string; pnr: string }
  | { status: "no_match"; pnr: string };

/** Marks the desk's hold with this PNR as issued. Bookings the desk didn't make are left alone. */
export async function recordIssuedTicket(ticket: IssuedTicket): Promise<RecordResult> {
  const job = await prisma.bookingJob.findFirst({
    where: { pnr: ticket.pnr, createdBy: { startsWith: DESK }, status: "SUCCESS" },
    orderBy: { createdAt: "desc" },
    select: { id: true, ticketStatus: true },
  });
  if (!job) return { status: "no_match", pnr: ticket.pnr };
  if (job.ticketStatus === "ISSUED") return { status: "already", jobId: job.id, pnr: ticket.pnr };
  await prisma.bookingJob.update({
    where: { id: job.id },
    data: {
      ticketStatus: "ISSUED",
      issuedAt: new Date(),
      issuedAmount: ticket.amount,
      issuedPassengers: ticket.passengers.join(", ") || null,
    },
  });
  return { status: "recorded", jobId: job.id, pnr: ticket.pnr };
}
