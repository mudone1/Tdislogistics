import { AIRLINE_EMAIL_CONFIG, ALWAYS_COPY } from "@/modules/email-management/config/airlineEmailConfig";
import { formatPassengerList, renderTemplate } from "@/modules/email-management/config/emailTemplates";

// "draft reschedule 25 Dec 3pm" on a ticket (TDIS, 2026-12-23) -> the mail in
// TDIS's saved format, and the airline's addresses. Staff send it themselves.

export type RequestType = "OPEN" | "SUSPEND" | "REFUND" | "VOID" | "RESCHEDULE" | "REFUND_DISRUPTION" | "RESCHEDULE_DISRUPTION";

export interface MailRequest {
  type: RequestType | null;
  airline: string | null; // a key of AIRLINE_EMAIL_CONFIG
  pnr: string | null;
  passengers: string[];
  route: string | null;
  date: string | null; // YYYY-MM-DD, the new date of a reschedule
  time: string | null; // HH:MM
}

/** What staff ask for, from their own words only, never from the ticket. */
export function requestTypeIn(said: string): RequestType | null {
  const disrupted = /\bdisrupt/i.test(said);
  if (/\bre-?\s?schedul/i.test(said)) return disrupted ? "RESCHEDULE_DISRUPTION" : "RESCHEDULE";
  if (/\brefund/i.test(said)) return disrupted ? "REFUND_DISRUPTION" : "REFUND";
  if (/\bsuspend/i.test(said)) return "SUSPEND";
  if (/\bvoid/i.test(said)) return "VOID";
  if (/\bopen\b/i.test(said)) return "OPEN";
  return null;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The model's JSON, checked. Anything doubtful becomes null and is asked for. */
export function parseMailRequest(raw: string, said: string): MailRequest {
  let d: Record<string, unknown> = {};
  try {
    d = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as Record<string, unknown>) ?? {};
  } catch {
    // nothing readable: everything is missing
  }
  const airline = text(d.airline)?.toUpperCase() ?? "";
  const pnr = text(d.pnr)?.toUpperCase().replace(/\s+/g, "") ?? "";
  const date = text(d.date) ?? "";
  const time = text(d.time) ?? "";
  return {
    type: requestTypeIn(said),
    airline: Object.hasOwn(AIRLINE_EMAIL_CONFIG, airline) ? airline : null,
    pnr: /^[A-Z0-9]{5,7}$/.test(pnr) ? pnr : null,
    passengers: Array.isArray(d.passengers) ? d.passengers.map(text).filter((p): p is string => !!p) : [],
    route: text(d.route)?.toUpperCase() ?? null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : null,
    time: /^\d{2}:\d{2}$/.test(time) ? time : null,
  };
}

/** What still has to come from staff before there is a draft. */
export function missingParts(r: MailRequest): string[] {
  const reschedule = r.type?.startsWith("RESCHEDULE");
  return [
    !r.type && "what to ask for (open, suspend, void, refund or reschedule)",
    !r.airline && "the airline",
    !r.pnr && "the PNR",
    !r.passengers.length && "the passenger's name",
    reschedule && !r.route && "the route",
    reschedule && !r.date && "the new date",
  ].filter((m): m is string => !!m);
}

/** The subject and the mail, apart so each is copied on its own (TDIS, 2026-12-24), and the addresses: To first, then the copies. */
export function draftFor(r: MailRequest): { subject: string; mail: string; emails: string[] } {
  const list = formatPassengerList(r.passengers);
  const mail = renderTemplate(r.type!, {
    PNR: r.pnr!,
    PASSENGER_NAME: r.passengers.length > 1 ? list : r.passengers[0],
    PASSENGER_LIST: list,
    ...(r.route ? { ROUTE: r.route } : {}),
    ...(r.date ? { TRAVEL_DATE: r.date.split("-").reverse().join("/") } : {}),
    ...(r.time ? { DEPARTURE_TIME: r.time } : {}),
  })!;
  return { subject: mail.subject, mail: mail.body, emails: [...AIRLINE_EMAIL_CONFIG[r.airline!].recipients.map((x) => x.email), ALWAYS_COPY] };
}
