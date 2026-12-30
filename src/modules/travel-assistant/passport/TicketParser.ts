import { visionJsonCompletion } from "../ai/llmClient";

export interface TicketParseResult {
  isTicket: boolean;
  readable: boolean;
  passengerNames: string[]; // every passenger listed, in printed order — a booking can hold several
  pnr: string | null; // validated 5-6 alphanumeric — never a 13-digit ticket number, see validatePnr
  ticketNumber: string | null; // validated ~10-14 digit ticket/e-ticket number, when a real PNR isn't shown
  onHold?: boolean; // a booking on hold, not yet ticketed: only its PNR is given, without X (TDIS, 2026-12-22)
}

// A ticket counts here when it has at least one passenger name AND at
// least one real identifier (PNR or ticket number) — a PNR alone was the
// original bar, but a real ticket often shows only a 13-digit ticket
// number with no separate PNR visible at all, and that's still a valid,
// useful extraction (see the worked example this prompt is calibrated
// against). Anything short of a name + an identifier falls through as
// "not a ticket" rather than a half-filled result.
export const TICKET_PROMPT = `You are looking at a photo, most likely a screenshot of an airline booking/ticket confirmation.

Determine whether it is an ISSUED AIRLINE TICKET or BOOKING/RESERVATION CONFIRMATION belonging to a passenger — it must clearly show at least one full passenger name, AND at least one of: a PNR/booking reference, or a ticket number.

This includes NOT JUST a classic e-ticket/boarding-pass design — it very often looks like a screenshot of a booking engine's own webpage, e.g. a green-branded "Manage My Booking" page (Enugu Air and similar carriers on the shared VARS/Videcom booking platform) showing the PNR in large text near the top, a "Manage My Booking" heading with the PNR repeated beside it, flight route/date/time, one or more passenger rows (name, "Adult"/"Child", check-in status), and possibly a "TTL Payment Instructions" / "Outstanding payment" / "Payment Summary" section below — that whole page counts as a ticket/booking confirmation for this purpose (it doesn't need to already be paid/issued — a held booking with a visible PNR and passenger name(s) still counts).

BOOKING ON HOLD — ONLY these two exact designs (Aero, Arik, Air Peace, Ibom booking sites) count, even when no passenger name is visible, as long as the PNR is legible:
1. A booking website page with the heading "Reservation Completed Successfully!" (or "Succesfully"), a tick in a circle above it, a "PNR: XXXXXX" button with a copy icon, and the line "You have to confirm your reservation and purchase your tickets until <date>".
2. An email headed "Reservation Notification" with the subtitle "Passenger Itinerary Not Valid for Travel", the line "Your reservation has been completed PNR option has been set", and the PNR in a "Your PNR No" box.
For exactly these two designs set "onHold": true. For EVERYTHING else set "onHold": false, including any other held booking, payment page, Manage My Booking page or issued ticket.

A single booking/PNR very often covers MULTIPLE passengers travelling together — list every one shown, not just the first.

CAREFULLY DISTINGUISH these two DIFFERENT identifiers — do not confuse one for the other:
- PNR / Booking Reference / Record Locator: SHORT — normally 5 or 6 characters, letters and/or digits (e.g. "AB12CD", "LQ8R2P", "F3J6LK"). Overland Airways prints a longer one under "Pnr Ref." or "Booking ref:": 7 or 8 characters, starting with a digit and ending in a letter (e.g. "1234567A", "2994F75A") — that IS its PNR.
- Ticket Number / E-Ticket Number: LONG — usually 13 digits, all-numeric (e.g. "7252108185858"). Overland Airways' starts with letters under "Ticket #" (e.g. "OLA0012345678"). If the only reference-looking value on the page is a long digit string like this, it is the TICKET NUMBER, not the PNR — a 13-digit number must never be returned as "pnr".
- IGNORE and do not return as either: invoice number, receipt number, transaction ID, barcode number, QR code data, payment reference, tax number — none of these are a PNR or a ticket number.

It is NOT a ticket for this purpose if:
- It's a government-issued photo ID card (passport, National ID, driver's license, voter's card) — that's a different document type, handled elsewhere.
- It's a payment/bank transfer receipt, invoice, or transaction confirmation.
- It's a flight SEARCH RESULTS page (flight times/prices being compared, no confirmed booking/PNR yet).
- No passenger name is legible (except the two BOOKING ON HOLD designs above with a legible PNR), or neither a PNR nor a ticket number is legible.
- Any other unrelated image.

If it is NOT a ticket (by this strict definition), return exactly: {"isTicket": false}

If it IS a ticket, extract:
- "readable": true only if at least one passenger name AND at least one of (pnr, ticketNumber) are clearly legible, false otherwise.
- "passengerNames": an array of every passenger's full name exactly as printed, in the order they're listed on the page. A single-passenger booking still returns a one-element array.
- "pnr": the PNR/booking reference exactly as printed, ONLY if it matches one of the PNR shapes above — otherwise null. Do not guess or force-fit a longer value into this field.
- "ticketNumber": the ticket/e-ticket number exactly as printed, ONLY if it matches one of the long shapes above — otherwise null.
- "onHold": true ONLY for the two BOOKING ON HOLD designs above, false otherwise.

Rules:
- Never invent or guess a value. If you are not genuinely confident a field is correct and clearly legible, return null for it rather than a low-confidence guess — accuracy matters more than filling every field.
- If no name at all is legible, use an empty array for passengerNames.
- Return ONLY a JSON object, e.g.: {"isTicket": true, "readable": true, "passengerNames": ["John Michael Doe"], "pnr": null, "ticketNumber": "7252108185858"}`;

interface VisionResult {
  isTicket?: unknown;
  readable?: unknown;
  passengerNames?: unknown;
  pnr?: unknown;
  ticketNumber?: unknown;
  onHold?: unknown;
}

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

// A round-trip (or multi-leg) booking lists the SAME passenger once per
// leg — confirmed live: a 2-leg round trip returned "SEYI ADEKUNLE" twice.
// Dedupe case/whitespace-insensitively so a shared PNR with one traveller
// on multiple legs still returns just the one name, while a booking with
// genuinely different passengers keeps every distinct one.
function strArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const names = v.map((item) => str(item)).filter((s): s is string => s != null);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(name);
  }
  return deduped;
}

// Deterministic validation, not just prompt guidance — same reasoning as
// every other extraction rule in this codebase: the model can still return
// a value in the wrong shape, so the format itself is the real check.
// Overland Airways (TDIS, 2026-12-19): PNR "1234567A", ticket "OLA0012345678".
// Its booking page can also show a letter inside the ref: "2994F75A" (a
// pending hold, 2026-12-21).
const PNR_PATTERN = /^(?:[A-Z0-9]{5,6}|\d{6,8}[A-Z]|\d[A-Z0-9]{5,6}[A-Z])$/;
const TICKET_NUMBER_PATTERN = /^(?:[A-Z]{2,3})?\d{10,14}$/;

function validatePnr(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  return PNR_PATTERN.test(cleaned) ? cleaned : null;
}

function validateTicketNumber(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, "");
  return TICKET_NUMBER_PATTERN.test(cleaned) ? cleaned : null;
}

const NOT_A_TICKET: TicketParseResult = {
  isTicket: false,
  readable: false,
  passengerNames: [],
  pnr: null,
  ticketNumber: null,
};

/**
 * namesEnough: "X" was asked on this image, so the names are given even when
 * the ticket's PNR and number are in a format not known here. Without it
 * (checking whether an image is a ticket at all) an identifier is required.
 */
export async function parseTicketImage(buffer: Buffer, mimeType: string, opts: { namesEnough?: boolean } = {}): Promise<TicketParseResult> {
  const dataUrl = `data:${mimeType};base64,${buffer.toString("base64")}`;

  // CORRECTED (2026-08-15, live): same fix as PassportParser.ts's identical
  // pattern — swallowing a genuine visionJsonCompletion failure (Groq
  // rate-limited/unreachable) into the same silent "not a ticket" path a
  // malformed-JSON response gets below made a real service outage
  // indistinguishable from "this just isn't a ticket," and DocumentParser.ts
  // runs this concurrently with parseIdDocumentImage — so a vision-API
  // outage produced a WhatsApp ID/ticket upload with NO reply at all. A
  // genuine API/network failure now propagates instead, so the caller's own
  // catch block (imageHandler.ts) sends an honest error instead of silence.
  const raw = await visionJsonCompletion(TICKET_PROMPT, [dataUrl]);
  return parseTicketJson(raw, opts);
}

/** The model's answer to TICKET_PROMPT, checked. */
export function parseTicketJson(raw: string, opts: { namesEnough?: boolean } = {}): TicketParseResult {
  let parsed: VisionResult;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NOT_A_TICKET;
  }

  if (parsed.isTicket !== true) return NOT_A_TICKET;

  const passengerNames = strArray(parsed.passengerNames);
  let pnr = validatePnr(str(parsed.pnr));
  let ticketNumber = validateTicketNumber(str(parsed.ticketNumber));

  // Intelligent correction: a 13-digit ticket number sitting in "pnr"
  // fails validatePnr's shape check above and would otherwise just be
  // dropped — but it's real data, so re-check it against the ticket-number
  // shape instead of discarding it (this is the exact live-confirmed bug:
  // "7252108185858" returned as PNR).
  if (!pnr && !ticketNumber) {
    ticketNumber = validateTicketNumber(str(parsed.pnr));
  }

  // On hold: a PNR and no ticket number. Names aren't needed, only the PNR is given.
  if (parsed.onHold === true && pnr && !ticketNumber) {
    return { isTicket: true, readable: true, passengerNames, pnr, ticketNumber: null, onHold: true };
  }

  const hasIdentifier = pnr != null || ticketNumber != null;
  const enough = hasIdentifier || opts.namesEnough === true;
  const readable = parsed.readable === true && passengerNames.length > 0 && enough;

  // A booking page with names but a reference in a format not known here is
  // still a ticket, just not one to read without X. Calling it "not a
  // ticket" sent it on to the name-list check, and the bot posted the
  // passenger names of an Overland hold (ref "2994F75A") nobody asked for
  // (TDIS, 2026-12-21).
  if (passengerNames.length > 0 && !enough) {
    return { isTicket: true, readable: false, passengerNames, pnr: null, ticketNumber: null };
  }
  if (passengerNames.length === 0 || !enough) return NOT_A_TICKET;

  return {
    isTicket: true,
    readable,
    passengerNames,
    pnr,
    ticketNumber,
  };
}
