import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isSignIn, isSignOut, parseStaffList, senderNumbers, type LoginPool } from "./loginPool";
import { PAY_HEAD, PayApprovals, type PayAsk } from "./payApprovals";
import { findAirlineNames } from "../../src/flights/lib/airlines";
import { shiftEnd, lagosTime } from "./shifts";
import { isOnlyTime, pickListed } from "./timePick";
import { SeatWatcher, MAX_WATCHES, from12h, hasSeat, isBareMonitorTrigger, isFull, isMonitorTrigger, monitorCommand, monitorToBooking, type Watch, type WatchStore } from "./seatWatch";
import { dirname, join } from "node:path";
import { cabinsIn } from "../../src/modules/booking-desk/cabinSections";
import { splitLegs } from "../../src/modules/booking-desk/legSections";
import { timeLimitAt, timeLimitLabel } from "../../src/modules/booking-desk/holdTimeLimit";
import { readRebookStop } from "../../src/modules/travel-assistant/booking/rebookErrors";
import { canReadPnr, cabinOf, eachFlightOnce, handRequest, onTicket, type Cabin, type PnrOnSite } from "../../src/modules/booking-desk/rebookByHand";
import { resolveTemplate } from "../../src/modules/whatsapp-ops/templates/catalog";
import { AIRLINE_EMAIL_CONFIG, ALWAYS_COPY } from "../../src/modules/email-management/config/airlineEmailConfig";
import { dailyReportMessage, isDailyReportCommand, readReportDay, type DailyReportResult } from "./dailyReport";

// The desk's fixed messages, editable in the ops dashboard (Settings →
// Booking desk). whatsapp.ts plugs in the dashboard's edits; without it (tests)
// the default wording is used.
type Wording = (key: string, vars?: Record<string, string | number | null | undefined>) => string;
let wording: Wording = (key, vars) => resolveTemplate(key, new Map(), vars);
export function setDeskWording(fn: Wording): void {
  wording = fn;
}
const say: Wording = (key, vars) => wording(key, vars);

// Booking desk: book on hold from a customer group, with staff picking whose
// airline login to use in a control-room group.
//
//   Customer group: "B United Abuja to Lagos tomorrow 7am, Mr John Okafor,
//   0803..., john@x.com"  -> bot: "Copy"
//     - missing details -> bot asks; the same person's next message fills them
//     - asked time not there -> bot lists times; a number picks one
//   Control room: "United booking request — <group> ... Which login? 1. Florence
//   2. Mohammed" -> the next number sent there answers the oldest request.
//     - no answer: reminder at 2 min, again at 4 min, cancelled at 6 min
//   Booking runs with that staff member's own login (connector-service queues
//   a second booking on a login that's still busy). Screenshot -> customer
//   group; any failure -> control room only.
//   Replying "B" to the original request message starts it again.
//
// On when BOOKING_DESK=on. State is in memory: a restart drops requests that
// are still waiting (the customer can reply B to start again).

export interface DeskRequestDetails {
  airline: string | null;
  origin: string | null;
  destination: string | null;
  date: string | null;
  time: string | null;
  returnDate?: string | null;
  returnTime?: string | null;
  cabin?: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";
  returnCabin?: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST" | null; // the return's own cabin, when it differs
  passengers: { title: string | null; firstName: string; lastName: string; type?: "CHILD" | "INFANT"; dateOfBirth?: string; nin?: string }[];
  phone: string | null;
  email: string | null;
  // Multi-city on one PNR: every journey and the flight picked (origin/destination/date are the first one's).
  legs?: { origin: string; destination: string; date: string; time: string | null }[];
  /** Future Fare: date is the 10th day, or the first after it with seats (2026-12-27). */
  futureFare?: boolean;
}

export type ReadResult =
  | { status: "missing"; missing: string[]; request: DeskRequestDetails }
  | { status: "split"; requests: DeskRequestDetails[] }
  | { status: "choose"; request: DeskRequestDetails; flights: DeskFlight[]; askedTime: string | null; leg?: "outbound" | "return"; flight?: DeskFlight; soldOut?: string | null }
  | { status: "ready"; request: DeskRequestDetails; flight: DeskFlight; returnFlight?: DeskFlight }
  | { status: "none"; request: DeskRequestDetails; leg?: "outbound" | "return"; soldOut?: boolean; lastDate?: string }
  | { status: "error"; message: string; request: DeskRequestDetails };

export interface DeskFlight {
  departureTime: string;
  label: string;
  /** The fare in the asked cabin ("₦95,000"); null when that cabin has no seats. */
  price?: string | null;
  /** When the asked cabin has no seats: the next cabin that has, with its fare. */
  offer?: CabinOffer | null;
  seatStatus?: string | null; // "Sold out" when the airline says so
  /** Seats left on that fare, when the airline shows it. */
  seatsLeft?: number | null;
}

export interface CabinOffer {
  cabin: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST";
  name: string; // "Premium", "Business class"
  price: string; // "₦140,000"
  seatsLeft?: number | null;
}

/** " – 2 seats left", or nothing when the airline doesn't show it (never guessed; TDIS, 2026-12-22). */
export function seatsLeftText(n: number | null | undefined): string {
  return n != null && n > 0 ? ` – ${n} seat${n === 1 ? "" : "s"} left` : "";
}

const CABIN_WORDS: Record<string, string> = { ECONOMY: "economy", PREMIUM: "premium", BUSINESS: "business class", FIRST: "first class" };

/** "10:30am – ₦95,000", or "10:30am – no economy, Premium ₦140,000". */
/** Talk around a booking that fills in nothing: "copy", "ok", "kindly advise …". */
export function isChatter(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /^(?:ok(?:ay)?|okk+|copy|copied|noted|alright|sure|thanks?|thank you|pls|please|yes|no|wait|hold on|one moment|\?+|[\p{Extended_Pictographic}\s]+)[\s.!]*$/u.test(t) ||
    /^(?:@\S+\s+)?(?:kindly|pls|please)\s+(?:advi[cs]e|confirm|send|check)\b/.test(t);
}

/**
 * Whether a message while a request waits for details could be one of those
 * details. "I didn't receive ticket" was taken as an answer, re-read, and got
 * "Copy" and a second "Please send" (TDIS, 2026-12-21).
 */
export function looksLikeDetails(text: string): boolean {
  const t = text.trim();
  return (
    /\d{7,}|\+?\d[\d\s-]{8,}\d/.test(t) || // phone
    /\S+@\S+\.\S+/.test(t) || // email
    /\b(?:united|value\s*jet|vk|enugu|rano|xe\s*jet|overland|air\s*peace|arik|ibom|umza|max\s*air)\b/i.test(t) || // airline
    /\b\d{1,2}(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b|\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b|\b(?:today|tomorrow|tmrw)\b|\b\d{1,2}(?:st|nd|rd|th)\b/i.test(t) || // date
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b/i.test(t) || // time
    /\b[A-Z]{3}\b/.test(t) || // airport code
    /\b(?:mr|mrs|ms|miss|master|mstr|dr|chief|alhaji|alhaja|prof|engr|pastor|rev)\b\.?/i.test(t) || // title
    /\b(?:adult|child|children|kid|infant|baby|dob|born|return|one\s*way|business|economy|premium)\b/i.test(t) ||
    /\b[A-Z][a-z]+\s+[A-Z][a-z]+/.test(t) // a full name
  );
}

/** Overland's NIN is waited for, and this message has 6 digits together (11 count as a detail already). */
const asksNin = (missing?: string[]) => !!missing?.some((m) => /\bNIN\b/.test(m));
const hasNin = (text: string) => /(?<!\d)(?:\d{6}|\d{3}[ -]\d{3})(?!\d)/.test(text);

// The line under a hold picture with its ticket time limit (TDIS, 2026-12-25).
/** TDIS TICKETERS, the staff group where tickets are worked on. */
export const TICKETERS_GROUP = "120363411036125264@g.us";

const TIME_LIMIT = "Ticket time limit";
// ValueJet can sell a held seat before its time limit (TDIS, 2026-12-26).
const VALUEJET_NOTE = "Note: ValueJet seat may still be taken if not issued in time. We will reconfirm ticket validity once you give a go-ahead.";
/** A hold picture's caption without those lines: a reply to the picture must never take it for the travel date. */
export const withoutTimeLimit = (text: string) => text.replace(new RegExp(`\\n?^\\*?(?:${TIME_LIMIT}:|Note: ValueJet seat may).*$`, "gim"), "");

const REBOOK_NO = {
  issued: "it is already issued",
  departed: "the flight has already left",
  running: "it is being rebooked already",
  airline: "rebook isn't available on this airline yet. Reply *B* to the request to book it again",
};

/** "Ticket still valid till Sat 26 Dec, 4:14 PM (25 minutes left)". until: a hold's time limit, as saved. */
export function stillValid(until: string | null, now = Date.now()): string {
  const at = timeLimitAt(until);
  const label = timeLimitLabel(until);
  if (!at || !label) return "Ticket still valid";
  const min = Math.floor((at.getTime() - now) / 60_000);
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const hours = Math.floor(min / 60);
  const left = min < 1 ? "less than a minute" : min < 60 ? unit(min, "minute") : [unit(hours, "hour"), min % 60 ? unit(min % 60, "minute") : ""].filter(Boolean).join(" ");
  return say("desk.rebook_still_valid", { time: label, left });
}

/** The flight as it was on the ticket. */
const sameFlight = (time: string | null | undefined): DeskFlight => ({ departureTime: time ?? "", label: time ? label12h(time) : "the same flight" });

/** "3 pax", "only 3 passengers": answers the bot's question about how many are travelling. */
const isPaxCount = (text: string) => /^\D{0,20}\d{1,2}\s*(?:pax|passengers?|persons?|people)\b/i.test(text.trim());

/** "all adults": answers the bot's question about whose the ages are (TDIS, 2026-12-29). */
const isAllAdults = (text: string) => /^[\s"'*]*(?:they(?:'re| are)?\s+)?all\s+(?:are\s+)?adults?[\s"'*.!]*$/i.test(text);

/** The bot asked for the count and got the number alone: "6" is "6 pax" (TDIS, 2026-12-26). */
const bareCount = (text: string) => /^[\s"'*]*(\d{1,2})[\s"'*.!]*$/.exec(text)?.[1] ?? null;

const sameItems = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** "Business class" / "Premium" / "Economy" for the control room. */
export function cabinLabel(c: string | undefined | null): string {
  return c === "FIRST" ? "First class" : c === "BUSINESS" ? "Business class" : c === "PREMIUM" ? "Premium" : "Economy";
}

export function flightChoiceLine(f: DeskFlight, cabin: string | undefined): string {
  if (f.price) return `${f.label} – ${f.price}${seatsLeftText(f.seatsLeft)}`;
  if (f.offer) return `${f.label} – no ${CABIN_WORDS[cabin ?? "ECONOMY"] ?? "economy"}, ${f.offer.name} ${f.offer.price}${seatsLeftText(f.offer.seatsLeft)}`;
  return f.label;
}

export interface DeskLogin {
  userId: string;
  name: string;
}

export interface DeskJob {
  status: string;
  /** Overland: its security check is open on the TDIS computer, waiting for a person. */
  securityCheck?: { since: string; code?: string; worker?: string; handler?: string | null } | null;
  result?: {
    pnr: string | null;
    totalPayable: number | null;
    currency: string | null;
    hasScreenshot: boolean;
    screenshotUrl: string | null;
    /** Overland: the passengers, on a picture of their own. */
    screenshot2Url?: string | null;
    /** ValueJet: the flight leaves within the hour, so it was held with plain 8X (about 10 minutes). */
    /** The ticket time limit, Lagos time: "Sat 26 Dec, 4:14 PM". */
    timeLimit?: string | null;
  };
  error?: { message?: string; detail?: string | null };
}

/** "rebook": the bot's saved booking, or why it can't be booked again (website's rebook.ts). */
export type RebookLookup =
  | { status: "ready"; request: DeskRequestDetails; samePnr: boolean; oldTotal: number | null; usf: boolean }
  | { status: "valid"; until: string }
  | { status: "no"; reason: "not_found" | "issued" | "departed" | "running" | "airline" };

export interface OverlandDesk {
  result?: "yours" | "taken" | "closed" | "not-yours" | "released";
  handler?: string | null;
  worker?: string | null;
  bookings?: { code: string; status: string; handler: string | null; name: string; route: string; date: string; pnr: string | null }[];
}

export interface DeskApi {
  /** departureTime: the outbound flight already picked (round trips: only the return is left). */
  /** contactDefaults: the group's description (default phone/email for what the request leaves out). */
  read(text: string, departureTime?: string, contactDefaults?: string, changes?: string, soldOutTimes?: string[], split?: { text: string; changes?: string; answers?: string }): Promise<ReadResult>;
  /** This request's flights searched, nothing read from text: monitor & book, and each booking of a split request. */
  check?(request: DeskRequestDetails, picked?: { departureTime?: string; soldOutTimes?: string[]; watch?: boolean }): Promise<ReadResult>;
  /** The passengers on a ticket / itinerary / ID card picture, one line each ("Mr John OKAFOR"). */
  readNames?(media: { buffer: Buffer; mimeType: string }): Promise<string[]>;
  /** Overland: who handles its security check, and the day's bookings (TDIS, 2026-12-24). */
  verification?(input: { action: "claim" | "release" | "status"; code?: string; staff?: { id: string; name: string } }): Promise<OverlandDesk>;
  logins(airline: string): Promise<DeskLogin[]>;
  book(input: { request: DeskRequestDetails; departureTime: string; returnTime?: string; userId: string; sessionKey: string; createdBy: string; groupName?: string; rebook?: { pnr: string; samePnr: boolean; more?: boolean; byHand?: boolean }; payNow?: { total: number } }): Promise<{ jobId: string; status: string; error?: string; /** Certainly not started. */ refused?: boolean; lowBalance?: number }>;
  /** A ticket the bot bought: recorded as issued on the site. */
  paid?(jobId: string): Promise<void>;
  /** "rebook": what the bot saved for this PNR. */
  rebookOf?(pnr: string): Promise<RebookLookup>;
  /** "rebook" on a ticket staff booked by hand: who is on the PNR, contacts and flights, read on the airline's site. */
  pnrOnSite?(input: { userId: string; airline: string; pnr: string }): Promise<PnrOnSite>;
  /** Stops a booking the airline hasn't been asked for yet; false: too late, it goes on. */
  cancel?(jobId: string): Promise<boolean>;
  job(jobId: string): Promise<DeskJob>;
  screenshot(url: string): Promise<Buffer>;
  /** The PNR (and airline, when it shows) on a ticket picture/PDF, or null. */
  readPnr(media: { buffer: Buffer; mimeType: string }): Promise<TicketRead | null>;
  /** The "R ..." text read into a real date (and time/route when written). Throws with the reason when there's no date. */
  readReschedule(text: string, earlier?: RescheduleAsk | null): Promise<RescheduleAsk>;
  /** The airline the bot booked this PNR on, or null when it didn't book it. */
  airlineOf(pnr: string): Promise<string | null>;
  /** Opens an issued ValueJet ticket with this staff member's login (throws with the reason when it can't). */
  openTicket(input: { userId: string; pnr: string }): Promise<{ pnr: string; flights: string[]; screenshot: Buffer | null }>;
  /** Reschedules a United/Enugu/XeJet/Rano ticket: "quote" stops at the amount to pay; "done" went through (nothing to pay). */
  /** "reset": the login's saved airline sessions are dropped (a fresh login next time). */
  forgetSessions?(input: { userId: string; airline: string }): Promise<void>;
  /** A staff member signed out (until: the end of the shift) or in again (null): their logins go first for signed-in quotes and balances. */
  offShift?(input: { userId: string; until: number | null }): Promise<void>;
  /** "Air Peace (Aero, Ibom, Arik) didn't accept the bot's sign-in", once each, for the control room. */
  craneSignInAlerts?(): Promise<{ name: string; since: string; reason: string; message?: string }[]>;
  /** The Daily Report for Air Peace, Aero, Ibom and Arik: that day's MCO files into the site's Daily Report (null: yesterday). */
  craneDailyReport?(day: string | null): Promise<DailyReportResult>;
  /** "bal update" in the deposit group: Air Peace, Aero, Ibom and Arik's balances, as the message to send. */
  craneBalanceUpdate?(chatJid?: string, channelId?: string): Promise<string | null>;
  /** "Q USF ...": fares on the United USF login, one line per flight. */
  usfQuote?(input: { text: string; quoted?: string }): Promise<{ legs: { route: string; date: string; lines: string[]; noPromo: boolean }[] }>;
  reschedule(input: { userId: string; airline: string; pnr: string; text: string; confirmFree?: boolean; time?: string }): Promise<
    | { status: "quote" | "done"; amount: number; screenshot: Buffer | null }
    | { status: "mail"; lastName: string | null; lastNames?: string[]; flights: string[]; route: string | null; time: string | null }
    | { status: "free"; oldFlight: string; newFlight: string }
    | { status: "noseat"; cabin: "ECONOMY" | "BUSINESS"; flight: string; seats: number }
    | { status: "choose"; times: string[]; date: string; route: string }
  >;
}

export interface DeskIO {
  sendText(chatId: string, text: string): Promise<void>;
  sendImage(chatId: string, buffer: Buffer, caption?: string): Promise<void>;
  /** Several pictures together, the caption on the first; throws only when none was sent. */
  sendImages?(chatId: string, images: Buffer[], caption?: string): Promise<void>;
  groupName(chatId: string): Promise<string>;
  /** The group's WhatsApp description ("" when none): partner groups write their default phone/email there. */
  groupDescription?(chatId: string): Promise<string>;
  /** False while the desk is off, paused or not connected: no seats are watched then. */
  active?(): boolean;
  /** For the Bot Performance page: how each reschedule or ticket opening ended. */
  record?(e: { kind: "reschedule" | "open"; airline: string; result: string }): void;
}

export interface DeskMessage {
  chatId: string;
  isGroup: boolean;
  senderId: string; // who sent it (group participant id, or the chat for a private chat)
  senderIds: (string | null | undefined)[]; // every id WhatsApp gives for the sender, for the admin check
  messageId: string | null;
  text: string;
  quoted: { messageId: string | null; text: string; senderId?: string | null } | null; // the message this one replies to (and who sent it)
  /** This message's own id, when messageId is the request it replies to. */
  ownId?: string | null;
  /** The name the sender shows on WhatsApp. */
  senderName?: string | null;
  /** Downloads the picture/PDF this message replies to, when it replies to one. */
  quotedMedia?: (() => Promise<{ buffer: Buffer; mimeType: string } | null>) | null;
}

// Airlines whose portal books a multi-city trip as one booking (TDIS, 2026-12-21: Enugu Air).
const ONE_PNR_MULTI_CITY = new Set(["ENUGU"]);
interface JoinedLegs {
  picks: ({ details: DeskRequestDetails; flight: DeskFlight } | undefined)[];
  total: number;
  failed: boolean;
}

/** "Business class — Mr Elijah Friday": which booking of a split request a message is about. */
const partLine = (d: DeskRequestDetails, byLeg?: boolean) =>
  byLeg ? `*${d.origin} to ${d.destination}${d.date ? `, ${shortDate(d.date)}` : ""} — ${passengerLine(d)}*` : `*${cabinLabel(d.cabin)} — ${passengerLine(d)}*`;
const IN_CONVERSATION = new Set<Stage>(["reading", "details", "choose", "cabin"]);

type Stage = "reading" | "details" | "choose" | "cabin" | "login" | "booking" | "done";

// One "B ...", with every booking it turns into (a split request, the rest of
// a party, another flight picked): "C" replying to it cancels them all (TDIS, 2026-12-24).
interface DeskOrder {
  cancelled: boolean;
  booked?: boolean; // at least one booking was made
  by?: CopyBy; // started with "copy"
  ids: Set<string>; // the messages it came from
  jobs: Set<string>; // bookings running now
  stopped: Set<string>; // bookings stopped before the airline was asked
}

// The person who replied "copy" to a request: asked privately (TDIS, 2026-12-25).
interface CopyBy {
  chat: string; // their private chat
  ids: string[]; // every id WhatsApp gives for them
}

/** Whose answers a request waits for: its chat's, or, for a "copy", its own private conversation. */
const convOf = (req: { chatId: string; conv?: string }) => req.conv ?? req.chatId;
const plainId = (id: string) => id.replace(/:\d+@/, "@");
const personIds = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id && !id.endsWith("@g.us")).map(plainId))];
const COPY_ANSWER_MS = 60 * 60_000;
const COPY_HEAD = /^\*(Request \d+ — .+?)\*/;

interface DeskRequest {
  id: number;
  by?: CopyBy; // "copy": nothing in the group but the itinerary, questions to this person
  conv?: string; // "copy": its own key, so several can be asked about at once
  gate?: boolean; // "copy", first read: dropped in silence unless it has a name, a date and a route
  order?: DeskOrder; // kept by every copy of the request
  pay?: { total: number }; // approved in the control room: bought at this total, not held
  kind: "book" | "open" | "reschedule"; // open: "open tkt" on a ValueJet ticket; reschedule: "R ..." on the others
  monitor?: boolean; // "MB ...": watch the flight, and book when a seat opens (TDIS, 2026-12-19)
  exact?: { out: string | null; back: string | null }; // MB: the exact flights to watch, when listed
  openNow?: string[]; // MB: other flights that have seats now
  watch?: Watch; // a seat opened on this watch: this is its booking
  usf?: boolean; // "B USF ...": United on the USF login (TDIS, 2026-12-17)
  // "rebook" on an expired ticket (TDIS, 2026-12-26): its PNR, whether the flight goes back on it, and its old price.
  rebook?: { pnr: string; samePnr: boolean; oldTotal: number | null; byHand?: boolean };
  // The same on a ticket staff booked by hand (TDIS, 2026-12-26): its PNR is read
  // with the picked login first, then it goes on as any rebook on that login.
  byHand?: { pnr: string; ticket: TicketRead; cabin: Cabin | null };
  picked?: DeskLogin; // the login that read the PNR: not asked for again
  saved?: DeskRequestDetails; // rebook: the saved booking, searched as it is (nothing is read from text)
  pnr: string | null; // open and reschedule
  change?: RescheduleChange; // reschedule only
  time?: string; // reschedule: the flight time the group picked
  chatId: string;
  group: string;
  senderId: string;
  sourceMessageId: string | null;
  text: string;
  stage: Stage;
  details: DeskRequestDetails | null;
  flights: DeskFlight[];
  flight: DeskFlight | null;
  returnFlight: DeskFlight | null;
  chooseLeg: "outbound" | "return";
  logins: DeskLogin[];
  allLogins?: DeskLogin[]; // every login for the airline (logins leaves out busy ones when a second account is asked)
  second?: boolean; // the picked login is busy: waiting for a second account, or for it to be free
  reminders: number;
  timer: ReturnType<typeof setTimeout> | null;
  contactDefaults?: string; // book: the group's description, read when the B came in
  changes?: string; // book: a reply's new details, which replace the earlier request's
  // Who may answer "Please send: …": the one who sent B, and the customer
  // whose message the B replied to (TDIS, 2026-12-18).
  customerId?: string | null;
  missing?: string[]; // what the last "Please send" asked for
  remindedMissing?: boolean; // "Still need: …" has been said for this request
  followUp?: { text: string; changes?: string; answers?: string[] }; // the request before a follow-up was added, to undo it
  // Passengers in different cabins (TDIS, 2026-12-20): the request as first
  // sent and the answers since, then, once split, the booking's own details.
  asked?: { text: string; changes?: string };
  answers?: string[];
  part?: DeskRequestDetails;
  byLeg?: boolean; // a part of a multi-city request: one journey (TDIS, 2026-12-21)
  // On an airline that holds every journey on one PNR: the journeys' flights
  // are picked one by one, then booked together (TDIS, 2026-12-21).
  joined?: { group: JoinedLegs; index: number };
  partly?: boolean; // some passengers are held already: details has only the others (TDIS, 2026-12-24)
  soldOutTimes?: string[]; // book: times found sold out while booking (ValueJet "CHECK ITIN/PAX")
  // Stage "cabin": what the group was offered: another class (one-way), or
  // only the leg that has seats (round trip). 1 books it, 2 disregards.
  offer?: { kind: "class"; cabin: CabinOffer } | { kind: "leg"; keep: "outbound" | "return" };
}

export const REMINDER_MS = Number(process.env.BOOKING_DESK_REMINDER_MS) || 2 * 60_000;
const POLL_MS = 2000; // 5s until 2026-12-23: a finished booking sat up to 5s before it was sent
const OFFER_TIMEOUT_MS = 5 * 60_000; // a class or leg offer nobody answers is dropped quietly
const OVERLAND_POLL_LIMIT_MS = 60 * 60_000; // its security check can wait 20 minutes for a person
const CHECK_REMINDER_MS = 10 * 60_000;
const OVERLAND_EXTRA = 1000; // TDIS, 2026-12-24
const POLL_LIMIT_MS = 25 * 60_000; // a booking queued behind a busy login can wait a while

// Every airline login a booking can use (USF has its own).
export interface ShiftPick {
  userId: string;
  name: string;
  until: number;
  out?: number; // picked because they signed out, and when
}
export interface SavedPicks {
  shift: ShiftPick[];
  airlines: Record<string, { picks: ShiftPick[]; until: number }>;
}
export interface PickStore {
  load(): SavedPicks;
  save(picks: SavedPicks): void;
}
const LOGIN_KEYS = ["UNITED", "UNITED_USF", "VALUEJET", "ENUGU", "XEJET", "RANO", "AIRPEACE", "AERO", "IBOM", "ARIK", "OVERLAND"];
const SIGN_OUT_ASK_TTL_MS = 3 * 60 * 60_000;
const SECOND_SIGN_OUT_TTL_MS = 15 * 60_000; // "And who else?": a number long after is for something else
interface StaffLogins {
  name: string;
  logins: Map<string, DeskLogin>; // login key -> their login
}
const firstName = (name: string) => name.trim().split(/\s+/)[0]?.replace(/[.,!]$/, "").toLowerCase() ?? "";

const AIRLINE_NAMES: Record<string, string> = {
  UNITED: "United",
  ENUGU: "Enugu Air",
  RANO: "Rano Air",
  XEJET: "XeJet",
  VALUEJET: "ValueJet",
  AIRPEACE: "Air Peace",
  AERO: "Aero",
  IBOM: "Ibom Air",
  ARIK: "Arik Air",
  OVERLAND: "Overland",
};

const keyName = (key: string) => (key === "UNITED_USF" ? "United USF" : (AIRLINE_NAMES[key] ?? key));

/** "B ..." / "b: ..." with something after it. */
export function isBookingTrigger(text: string): boolean {
  return /^\s*b(?:\s*[:,.\-]\s*|\s+)\S/i.test(text) && !/^\s*b\s*[:,.\-]?\s*$/i.test(text);
}

/** Bare "B" (a reply to an earlier request, to start it again). */
export function isBareTrigger(text: string): boolean {
  return /^\s*b\s*[.!]?\s*$/i.test(text);
}

/** "copy", which only counts as a reply to a booking request. */
export function isCopyCommand(text: string): boolean {
  return /^\s*copy\s*[.!]*\s*$/i.test(text);
}

/**
 * Whether a message "copy" replies to could be a booking request, before it is
 * read: it has a travel date, or asks for Future Fare, whose date is always 10
 * days ahead (2026-12-27), and isn't about a ticket, a price or a change.
 * The reading then checks the name, date and route (TDIS, 2026-12-25).
 */
export function mayBeRequest(text: string): boolean {
  const t = text.trim();
  if (isBookingTrigger(t) || isBareTrigger(t) || isMonitorTrigger(t) || isRescheduleTrigger(t) || isOpenTicketTrigger(t) || isRebookTrigger(t)) return false; // has its own command
  if (/₦|\bpnr\b|booking\s*ref|\b(?:re-?schedul|refund|cancel|void|postpone|how\s+much)/i.test(t)) return false;
  if (/\bissu(?:e|ed|ance)\b/i.test(t) && !/\bbook/i.test(t)) return false;
  return (
    /\bfuture\s*(?:full\s*)?fare\b/i.test(t) ||
    /\d{1,2}\s*(?:st|nd|rd|th)?\s*(?:of\s+)?[\s,.\-/]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,.\-/]*\d{1,2}/i.test(t) ||
    /\b\d{1,2}\s*[/.\- ]\s*\d{1,2}\s*[/.\- ]\s*(?:20)?\d{2}\b|\b\d{1,2}[/-]\d{1,2}\b|\b20\d{2}-\d{2}-\d{2}\b/.test(t) ||
    /\b(?:today|tonight|tomorrow|tomorow|tommorow|tommorrow|tmr|tmrw|tmw|2moro|2morrow|(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?)\b/i.test(t) ||
    /\b\d{1,2}(?:st|nd|rd|th)\b/i.test(t)
  );
}

/** "B USF ..." (TDIS, 2026-12-17): a United booking on the USF login. */
export function isUsfBooking(text: string): boolean {
  return /^\s*b\s*[:,.\-]?\s*usf\b/i.test(text);
}

export function stripTrigger(text: string): string {
  return text.replace(/^\s*b(?:\s*[:,.\-]\s*|\s+)/i, "").trim();
}

/** The airline a message names: ValueJet / a VK flight, United / UN flight, Enugu Air, XeJet, Rano. */
/** "change login", "new login United", "switch login": drop this shift's pick. */
/** A request from a private chat with the bot, not a group. */
const isPrivate = (req: { group: string }) => req.group === "a private chat";
const privateSender = (req: { chatId: string }) => {
  const id = req.chatId.split("@")[0]!.split(":")[0]!;
  return /^\d{10,15}$/.test(id) ? `+${id}` : req.chatId;
};

export const isChangeLogin = (text: string) => /^\s*(?:change|new|switch|another)\s+login\b/i.test(text);

type DeskAirlineKey = "VALUEJET" | "UNITED" | "ENUGU" | "XEJET" | "RANO" | "AIRPEACE" | "AERO" | "IBOM" | "ARIK";
export function airlineInText(text: string): DeskAirlineKey | null {
  if (/value\s*jet|\bVK\s?\d{2,4}\b/i.test(text)) return "VALUEJET";
  if (/\bunited\b|\bUN\s?0?\d{3}\b/i.test(text)) return "UNITED";
  if (/\benugu\s*air\b/i.test(text)) return "ENUGU";
  if (/\bxe\s*jet\b/i.test(text)) return "XEJET";
  if (/\brano\b/i.test(text)) return "RANO";
  if (/\bair\s*peace\b|\bP4\s?-?\d{3,4}\b/i.test(text)) return "AIRPEACE";
  // Written out only (Arike, Ibomo are names): Aero / N2, Ibom / QI, Arik / W3 (TDIS, 2026-12-21).
  if (/\baero\b|\bN2\s?-?\d{3,4}\b/i.test(text)) return "AERO";
  if (/\bibom(?:\s*-?air)?\b|\bibomair\b|\bQI\s?-?\d{3,4}\b/i.test(text)) return "IBOM";
  if (/\barik\b|\bW3\s?-?\d{3,4}\b/i.test(text)) return "ARIK";
  // Nicknames and misspellings ("VK", "UN", "valujet").
  const named = findAirlineNames(text.toLowerCase()).ids.find((id) => ["VALUEJET", "UNITED", "ENUGU", "XEJET", "RANO"].includes(id)); // not Air Peace: "Peace" is also a name
  return (named as DeskAirlineKey | undefined) ?? null;
}

// Crane portals too (TDIS, 2026-12-22): Air Peace, Aero, Ibom, Arik.
const RESCHEDULE_AIRLINES = ["UNITED", "ENUGU", "XEJET", "RANO", "AIRPEACE", "AERO", "IBOM", "ARIK"];

export interface TicketRead {
  pnr: string;
  airline: string | null;
  surnames?: string[];
  flights: { from: string; to: string; date: string | null; time: string | null; cls?: string; baggageKg?: number }[];
  amount?: number | null;
}

/** Between the changes of a request replied to more than once; the site applies them in order. */
export const CHANGE_SEPARATOR = "\n---\n";

/** A reply that carries booking details: a date, time, route, airline or a titled name. Not "thanks", "ok", "1". */
export function hasBookingDetails(text: string): boolean {
  const t = text.trim();
  if (!t || /^\d{1,2}$/.test(t)) return false;
  const month = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const dayMonth = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?(?:${month})\\b|\\b(?:${month})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "i");
  const numericDate = /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/;
  const dayWord = /\b(?:today|tomorrow|tmr|tmrw|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
  const time = /\b\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?\s?m|p\.?\s?m)\b|\b\d{1,2}:\d{2}\b|\bsame\s+time\b/i;
  const codes = /\b[A-Z]{3}\s*[-–>\/]\s*[A-Z]{3}\b/i;
  const cities =
    "abuja|lagos|port\\s*harcourt|phc|kano|enugu|owerri|asaba|benin|calabar|uyo|kaduna|sokoto|maiduguri|yola|jos|ilorin|akure|gombe|bauchi|katsina|minna|makurdi|warri|ibadan|accra|abv|los|qow|abb|bni|cbq|quo|kad|sko|miu|yol|ilr|akr|qrw|enu|kan";
  const cityTo = new RegExp(`\\b(?:${cities})\\s+to\\s+(?:${cities})\\b`, "i");
  const name = /\b(?:mr|mrs|ms|miss|master|mstr|dr)\.?\s+[A-Za-z]/i;
  return (
    dayMonth.test(t) || numericDate.test(t) || dayWord.test(t) || time.test(t) || isOnlyTime(t) || codes.test(t) || cityTo.test(t) || name.test(t) ||
    airlineInText(t) !== null || /\b(economy|premium|business|first\s*class)\b/i.test(t)
  );
}

/** A reschedule ask written out in full ("R JOS-ABV 20 Dec 2026 12:20 return"), for a correction. */
export function rescheduleText(ask: RescheduleAsk): string {
  const [y, m, d] = ask.date.split("-").map(Number);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return [
    "R",
    ask.origin && ask.destination ? `${ask.origin}-${ask.destination}` : null,
    `${d} ${month} ${y}`,
    ask.time ?? (ask.sameTime ? "same time" : null),
    ask.leg === "return" ? "return" : ask.leg === "outbound" ? "outbound" : null,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface EarlierReschedule {
  pnr: string;
  airline: string;
  surnames: string[];
  flights: { from: string; to: string; date: string | null; time: string | null }[];
  ask: RescheduleAsk;
}

export interface RescheduleAsk {
  origin: string | null;
  destination: string | null;
  date: string; // YYYY-MM-DD
  time: string | null;
  sameTime?: boolean;
  leg: "outbound" | "return" | null;
}

interface RescheduleChange {
  date: string;
  time: string | null;
  route: string | null; // "ABV-LOS"
  newRoute: boolean; // the route was written in the R message
  surnames: string[]; // every passenger's surname, from the ticket picture
}

/** "2026-12-13" → "13 Dec 2026". */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[m - 1]} ${y}`;
}

/** The new flight for the free-change question: "ABV - LOS 2026-12-20 19:30 (Economy)" -> "ABV-LOS, 20 December, 19:30". */
export function newFlightLine(newFlight: string): string {
  const m = newFlight.match(/([A-Z]{3})\s*-\s*([A-Z]{3})\s+(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}:\d{2}))?/);
  if (!m) return newFlight;
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return [`${m[1]}-${m[2]}`, `${Number(m[5])} ${months[Number(m[4]) - 1]}`, m[6]].filter(Boolean).join(", ");
}

/** Flights written on a ticket message: "KAN-ABV ... 16:30". */
export function flightsInText(text: string): TicketRead["flights"] {
  const out: TicketRead["flights"] = [];
  for (const line of text.split(/\n/)) {
    const route = /\b([A-Z]{3})\s*[-–]\s*([A-Z]{3})\b/.exec(line);
    if (!route) continue;
    const time = /\b(\d{1,2}):(\d{2})\b/.exec(line);
    out.push({ from: route[1], to: route[2], date: null, time: time ? `${time[1].padStart(2, "0")}:${time[2]}` : null });
  }
  return out;
}

/** The reschedule mail, the way TDIS staff write it. */
// Where staff send a reschedule mail, per airline: the mail group's own list,
// comma-separated so the whole line pastes into the mail's "To".
export const RESCHEDULE_EMAILS: Record<string, string> = Object.fromEntries(
  Object.values(AIRLINE_EMAIL_CONFIG).map((a) => [a.code, [...a.recipients.map((r) => r.email), ALWAYS_COPY].join(", ")])
);

export function rescheduleMail(m: { pnr: string; surnames: string[]; route: string | null; date: string | null; time: string | null }): string {
  return say("desk.mail", {
    pnr: m.pnr,
    surnames: (m.surnames.length ? m.surnames : ["(surname: see the ticket)"]).join("\n"),
    route: m.route ?? "(route: see the ticket)",
    date_time: [m.date ? shortDate(m.date) : "(date: see the request)", ...(m.time ? [m.time] : [])].join("\n"),
  });
}
const FREE_CHANGE_TTL_MS = 6 * 60 * 60_000; // an unanswered free change is forgotten after 6 hours
const TIME_CHOICE_TTL_MS = 2 * 60 * 60_000; // an unanswered time pick is forgotten after 2 hours

/** "R ABV-LOS 20th Dec 2pm" replying to a ticket. */
const USF_QUOTE = /^\s*(?:q|quote)\s*[:,.\-]?\s*usf\b[\s:,.\-]*/i;
/** "Q USF ABV-LOS 20 Dec" / "quote USF ...": fares on United's USF login, for the control room only. */
export function isUsfQuote(text: string): boolean {
  return USF_QUOTE.test(text);
}

/** How long a failed booking can still be started again with "reset". */
export const RESET_WINDOW_MS = 6 * 60 * 60 * 1000;

/** "reset" / "retry" in the control room. */
/** "C" or "cancel", replying to a B. */
export function isCancelCommand(text: string): boolean {
  return /^\s*(?:c|cancel)\s*[.!]?\s*$/i.test(text);
}

export function isResetCommand(text: string): boolean {
  return /^\s*(?:reset|retry|try again)\s*[.!]?\s*$/i.test(text);
}

/** "take OF-7F3K", "release OF-7F3K" (or just the word, replying to the notice), "overland status". */
export function overlandCommand(text: string, quoted?: string | null): { action: "claim" | "release" | "status"; code?: string } | null {
  if (/^\s*overland\s+status\s*[.!?]?\s*$/i.test(text)) return { action: "status" };
  const m = /^\s*(take|release)(?:\s+(of-[a-z0-9]{4}))?\s*[.!]?\s*$/i.exec(text);
  if (!m) return null;
  const code = m[2] ?? /\btake (OF-[A-Z0-9]{4})\b/.exec(quoted ?? "")?.[1];
  return code ? { action: m[1]!.toLowerCase() === "take" ? "claim" : "release", code: code.toUpperCase() } : null;
}

/** The Crane sites' refusal for a checked-in passenger: "PNR has coupon A or C status, offload or board it first" (Aero 1986CG). */
export function isCheckedIn(error: string): boolean {
  return /coupon\s+A\s+or\s+C\s+status|offload\s+or\s+board/i.test(error);
}

export function isRescheduleTrigger(text: string): boolean {
  return /^\s*R\s+\S/i.test(text);
}

export function stripRescheduleTrigger(text: string): string {
  return text.replace(/^\s*R\s+/i, "").trim();
}

/** "open tkt", "open ticket", "Open TKT ABC123". */
export function isOpenTicketTrigger(text: string): boolean {
  return /^\s*open\s*(?:tkt|ticket)\b/i.test(text);
}

const REBOOK_FILLER = /^(?:it|this|that|again|the|ticket|tkt|pnr|booking|pls|plz|please|boss|sir|ma|for|me|us)$/i;
// "Reinstate" is the same command (TDIS, 2026-12-26).
const REBOOK_WORD = /^\s*re[\s-]?(?:book|instate)\b/i;
// "rebook business": the cabin, asked for when the ticket doesn't show it.
const REBOOK_CABIN = /\b(?:(economy|premium|business)(?:\s+class)?|(first)\s+class)\b/i;
export const rebookCabin = (text: string): Cabin | null => {
  const m = REBOOK_CABIN.exec(text);
  return m ? ((m[1] ?? m[2])!.toUpperCase() as Cabin) : null;
};
const rebookWords = (text: string) => (REBOOK_WORD.test(text) ? text.replace(REBOOK_WORD, "").replace(REBOOK_CABIN, "").split(/[\s:,.!-]+/).filter((w) => w && !REBOOK_FILLER.test(w)) : null);
const isPnrWord = (w: string) => /^[A-Za-z0-9]{6}$/.test(w) && /[A-Za-z]/.test(w) && (/\d/.test(w) || w === w.toUpperCase());

/** "rebook", "Rebook 1ABCD2", "rebook business", "rebook this ticket please". Never a sentence with anything else in it. */
export function isRebookTrigger(text: string): boolean {
  const words = rebookWords(text);
  return !!words && (words.length === 0 || (words.length === 1 && isPnrWord(words[0]!)));
}

/**
 * The PNR on a tagged message. An ordinary message's capitals ("MONDAY") are
 * no PNR: one without a number is taken only when labelled or on its own line.
 */
export function taggedPnr(text: string): string | null {
  const pnr = pnrIn(withoutTimeLimit(text));
  if (!pnr || /\d/.test(pnr)) return pnr;
  const labelled = new RegExp(`\\b(?:PNR|REF(?:ERENCE)?|CODE)\\b[\\s:#-]*${pnr}\\b`, "i");
  return labelled.test(text) || text.split("\n").some((l) => l.replace(/[^A-Za-z0-9]/g, "") === pnr) ? pnr : null;
}

export function stripOpenTicketTrigger(text: string): string {
  return text.replace(/^\s*open\s*(?:tkt|ticket)\b[\s:,.-]*/i, "");
}

const NOT_PNR = new Set(["TICKET", "ITINER", "ABUJA", "LAGOS", "RETURN", "ADULTS", "FLIGHT", "ECONOM", "VALUEJ", "BOOKED", "ISSUED", "AMOUNT", "PLEASE", "THANKS"]);

/** A 6-character booking reference in the text: after "PNR" if written, else a code in capitals. */
export function pnrIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const labelled = /\b(?:PNR|BOOKING\s*REF(?:ERENCE)?|RESERVATION\s*CODE|REF)\b[\s:#-]*([A-Z0-9]{6})\b/i.exec(text);
  if (labelled && /[A-Z]/i.test(labelled[1])) return labelled[1].toUpperCase();
  const codes = Array.from(text.matchAll(/\b[A-Z0-9]{6}\b/g), (m) => m[0]).filter((c) => /[A-Z]/.test(c) && !/^\d+$/.test(c) && !NOT_PNR.has(c));
  return codes.find((c) => /\d/.test(c)) ?? codes[0] ?? null;
}

function chosenNumber(text: string, max: number): number | null {
  const m = /^\s*(\d{1,2})\s*[.)]?\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= max ? n : null;
}

/** "07:10" -> "07:10 AM". */
function label12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${String(h % 12 || 12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "United ABV → LOS, Thu 24 Dec, 07:00 AM" (and the return, and the cabin when not economy). */
function watchLine(w: Pick<Watch, "details" | "exact" | "exactReturn">, label?: string): string {
  const d = w.details;
  const at = (t: string | null | undefined) => (t ? label12h(t) : "any time");
  return [
    `${AIRLINE_NAMES[d.airline ?? ""] ?? d.airline} ${d.origin} → ${d.destination}, ${formatDate(d.date)}, ${label ?? at(w.exact ?? d.time)}`,
    ...(d.returnDate ? [`return ${formatDate(d.returnDate)}, ${at(w.exactReturn ?? d.returnTime)}`] : []),
    ...(d.cabin && d.cabin !== "ECONOMY" ? [cabinLabel(d.cabin)] : []),
  ].join(", ");
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * The first `seats` passengers who need a seat, plus the infants that can go
 * on their adults' laps (one per adult). Infants never take a seat. With two
 * adults or more, an adult is kept for the ones left. With one adult the
 * children go on a ticket of their own; where the airline's site needs an adult
 * on every ticket (childAlone false), nobody is parted (TDIS, 2026-12-28).
 */
export function takeSeats<P extends { type?: "CHILD" | "INFANT" }>(passengers: P[], seats: number, childAlone = true): { group: P[]; left: P[] } {
  const seated = passengers.filter((p) => p.type !== "INFANT");
  const infants = passengers.filter((p) => p.type === "INFANT");
  const grown = seated.filter((p) => !p.type);
  if (!childAlone && seats > 0 && grown.length <= 1) return { group: passengers, left: [] };
  let takenSeated = seated.slice(0, Math.max(0, seats));
  if (seats > 0 && seats < seated.length && grown.length > 1) {
    const withThem = grown.slice(0, Math.min(seats, grown.length - 1));
    takenSeated = [...withThem, ...seated.filter((p) => p.type).slice(0, seats - withThem.length)];
  }
  const adults = takenSeated.filter((p) => !p.type).length;
  const takenInfants = infants.slice(0, adults);
  const taken = new Set<P>([...takenSeated, ...takenInfants]);
  return { group: passengers.filter((p) => taken.has(p)), left: passengers.filter((p) => !taken.has(p)) };
}

/** The airlines whose sites take a ticket with no adult (as CHILD_ALONE_AIRLINES in the site's leadChild.ts). */
const CHILD_ALONE = new Set(["AIRPEACE", "ARIK", "AERO", "IBOM", "VALUEJET"]);

/**
 * The most passengers on one booking: two on United's premium and business,
 * whose cheap seats aren't given to a bigger party (TDIS, 2026-12-24).
 */
export function mostPerBooking(d: Pick<DeskRequestDetails, "airline" | "cabin" | "returnCabin" | "returnDate">): number {
  const high = (c: string | null | undefined) => !!c && c !== "ECONOMY";
  return d.airline === "UNITED" && (high(d.cabin) || (!!d.returnDate && high(d.returnCabin))) ? 2 : Infinity;
}

/** The same travellers, whatever the order of each one's names. */
function samePeople(a: DeskRequestDetails, b: DeskRequestDetails): boolean {
  const key = (d: DeskRequestDetails) => d.passengers.map((p) => `${p.firstName} ${p.lastName}`.toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ")).sort().join("|");
  return key(a) === key(b);
}

function passengerLine(details: DeskRequestDetails): string {
  const [lead, ...rest] = details.passengers;
  if (!lead) return "";
  const name = [lead.title, lead.firstName, lead.lastName].filter(Boolean).join(" ");
  return rest.length ? `${name} (+${rest.length} more)` : name;
}

export class BookingDesk {
  private nextId = 1;
  private byChat = new Map<string, DeskRequest>();
  // The bookings of a split request still to be started, by chat: the next one
  // starts once the one before needs nothing more from the group.
  private parts = new Map<string, { req: DeskRequest; result?: Promise<ReadResult> }[]>();
  private bySource = new Map<string, string>(); // source message id -> its text, for "reply B"
  // A "B <changes>" reply's own message id -> the request it made (the
  // earlier details and every change since), so a reply to it builds on all.
  private replyChain = new Map<string, { base: string; changes: string[]; source?: string | null }>();
  // Messages edited in WhatsApp: id -> what it says now, and who edited it.
  private edits = new Map<string, { text: string; by: string | null }>();
  // An "R ..." message id -> the ticket it changed and what it asked, for a correction replying to it.
  private rescheduleBySource = new Map<string, EarlierReschedule>();
  // login is missing for a request that failed while being read.
  private failures: { req: DeskRequest; login?: DeskLogin; at: number }[] = [];
  /** The newest request read in each chat: "reset" never brings back an older one (TDIS, 2026-12-21). */
  private latestInChat = new Map<string, number>();
  private waitingForLogin: DeskRequest[] = [];
  private busyLogins = new Map<string, number>(); // `${userId}:${airline}` -> bookings in progress
  // The people picked in the control room, in order: the first one's login is
  // used on every airline until the shift ends, the next ones' when it's on
  // another booking (TDIS, 2026-12-18/19). Saved, so a restart keeps them.
  private shiftPicks: ShiftPick[] = [];
  // "change login United": that airline has its own picks for the rest of the shift.
  private airlinePicks = new Map<string, { picks: ShiftPick[]; until: number }>();
  // Free reschedules waiting for the control room's Y (go ahead) or N (cancel), newest last.
  // Instant payments waiting for the control room's Y and 4-digit number.
  private payments: PayApprovals<PayWhat>;
  private freeChanges: { req: DeskRequest; login: DeskLogin; at: number }[] = [];
  // Reschedules waiting for the group to pick a flight time, by chat.
  private timeChoices = new Map<string, { req: DeskRequest; login: DeskLogin; times: string[]; at: number }>();

  constructor(
    private readonly api: DeskApi,
    private readonly io: DeskIO,
    private readonly controlRoom: ControlRoomStore,
    private readonly pool: LoginPool | null = null,
    watches: WatchStore | null = null,
    private readonly pickStore: PickStore | null = null,
    payStore: PayStore | null = null
  ) {
    this.payments = new PayApprovals<PayWhat>(payStore && { load: () => unpackPays(payStore.load()), save: (asks) => payStore.save(packPays(asks)) });
    for (const { ref, what } of this.payments.list()) {
      console.log(`[booking-desk] kept from before the restart: payment request ${ref}`);
      // "C" on the group's own message still cancels it.
      const order = what.req.order;
      for (const id of order?.ids ?? []) if (!this.orders.get(id)?.includes(order!)) this.orders.set(id, [...(this.orders.get(id) ?? []), order!]);
    }
    // The logins picked before a restart, those whose shift hasn't ended.
    const saved = this.pickStore?.load();
    if (saved) {
      const now = Date.now();
      this.shiftPicks = saved.shift.filter((p) => p.until > now);
      this.airlinePicks = new Map(Object.entries(saved.airlines).filter(([, a]) => a.until > now));
      if (this.shiftPicks.length > 0) {
        console.log(`[booking-desk] kept from before the restart: ${this.shiftPicks.map((p) => `${p.name}'s login until ${lagosTime(p.until)}`).join(", ")}`);
      }
    }
    const check = this.api.check?.bind(this.api);
    this.watcher =
      watches && check
        ? new SeatWatcher(watches, {
            // MB: the airline's own seats only, never a backup source (TDIS, 2026-12-22).
            check: (details) => check(details, { watch: true }),
            active: () => this.io.active?.() ?? true,
            onOpen: (w, seat) => this.bookWatch(w, seat),
            onExpired: async (w) => void (await this.io.sendText(w.chatId, say("desk.mb_ended", { flight: watchLine(w) }))),
            onInterrupted: (w) => this.toControlRoom(say("desk.mb_interrupted", { group: w.group, flight: watchLine(w), login: w.login.name })),
            onErrors: (w, error) => this.toControlRoom(say("desk.mb_search_errors", { group: w.group, flight: watchLine(w), error })),
          })
        : null;
  }

  private readonly watcher: SeatWatcher | null;

  /** Goes on with the seats watched before a restart, and checks for an Air Peace sign-in alert. */
  startWatching(): void {
    this.watcher?.start();
    if (this.api.craneSignInAlerts && !this.alertTimer) {
      this.alertTimer = setInterval(() => void this.checkCraneSignIns(), CRANE_ALERT_EVERY_MS);
      this.alertTimer.unref?.();
    }
  }

  /** Fetches the day's reports and tells the control room; the nightly run only from the connected desk. */
  async dailyReport(day: string | null, nightly: boolean): Promise<void> {
    if (!this.api.craneDailyReport) return;
    if (nightly && (!this.controlRoom.get() || this.io.active?.() === false)) return;
    try {
      const result = await this.api.craneDailyReport(day);
      if (result.repeat && nightly) return; // the other number asked first and posts it
      await this.toControlRoom(dailyReportMessage(result));
    } catch (err) {
      await this.toControlRoom(`❌ Daily Report${day ? ` for ${day}` : ""} failed: ${errorText(err)}`);
    }
  }

  private alertTimer: ReturnType<typeof setInterval> | null = null;

  /** Only a connected desk with a control room takes the alert, so it is posted once, somewhere. */
  async checkCraneSignIns(): Promise<void> {
    if (!this.controlRoom.get() || this.io.active?.() === false) return;
    const alerts = await this.api.craneSignInAlerts?.().catch((err) => {
      console.warn("[booking-desk] airline sign-in check failed:", errorText(err));
      return [];
    });
    for (const alert of alerts ?? []) {
      await this.toControlRoom(alert.message ?? say("desk.airpeace_signin", { airline: alert.name, since: lagosTime(new Date(alert.since)), reason: alert.reason }));
    }
  }

  // Requests waiting for a free login from the pool.
  private poolQueue: DeskRequest[] = [];

  /** "set login group", the staff list, and "sign in" / "sign out" in the login group. */
  private async handlePool(msg: DeskMessage): Promise<boolean> {
    const pool = this.pool;
    if (!pool) return false;
    if (msg.isGroup && /^\s*set\s+login\s+group\s*$/i.test(msg.text)) {
      const ok = pool.setGroup(msg.chatId, msg.senderIds);
      await this.io.sendText(msg.chatId, ok ? say("desk.login_group_set") : say("desk.control_room_not_admin"));
      return true;
    }
    if (msg.chatId === this.controlRoom.get()) {
      const list = parseStaffList(msg.text);
      if (list) {
        pool.addStaff(list);
        await this.io.sendText(msg.chatId, `Saved ${list.length} staff number${list.length === 1 ? "" : "s"}: ${list.map((s) => s.name).join(", ")}.`);
        return true;
      }
    }
    // "bot intro" / "bot how" (TDIS, 2026-12-19): the staff guides, in this
    // group; "bot how" in TDIS TICKETERS too (2026-12-27).
    const guide = /^\s*bot\s+(intro|how)\s*[.!?]*\s*$/i.exec(msg.text);
    if (guide && (msg.chatId === pool.group() || (msg.chatId === TICKETERS_GROUP && guide[1].toLowerCase() === "how"))) {
      await this.io.sendText(msg.chatId, say(guide[1].toLowerCase() === "intro" ? "desk.bot_intro" : "desk.bot_how"));
      return true;
    }
    if (msg.chatId !== pool.group() || !(isSignOut(msg.text) || isSignIn(msg.text))) return false;
    const who = pool.staffName(msg.senderIds);
    const out = isSignOut(msg.text);
    if (who) pool.mark(who.number, out);
    // Signing in changes nothing: the login in use stays until someone signs out.
    if (!out) {
      if (who) await this.backOnShift(who.name);
      return true;
    }
    // Signing out (TDIS, 2026-12-18): the person going off shift's logins are
    // used for bookings until the end of the next shift. A number on the
    // staff list is known; otherwise the control room says who it was.
    const people = await this.staffLogins();
    const person = who ? people.find((p) => firstName(p.name) === firstName(who.name)) : undefined;
    if (person) {
      console.log(`[login-pool] ${who!.name} signed out: their logins are used this shift`);
      await this.useLoginsOf(person, people);
      return true;
    }
    if (people.length === 0) {
      await this.toControlRoom("🔑 Someone signed out, but no airline logins are saved on the staff accounts.");
      return true;
    }
    // Two people often sign out together (TDIS, 2026-12-23): each is asked for.
    const asking = this.signOutAsk && Date.now() < this.signOutAsk.until ? this.signOutAsk.senders : [];
    const sender = msg.senderId; // the person: senderIds starts with the group's own id (TDIS, 2026-12-24)
    this.signOutAsk = { people, until: Date.now() + SIGN_OUT_ASK_TTL_MS, senders: [...asking.filter((s) => s !== sender), sender] };
    if (this.signOutAsk.senders.length > 1) {
      await this.toControlRoom(`🔑 Another person signed out (${this.signOutAsk.senders.length} so far). Reply with a number for each of them, the login to use first first, for example *1 3*.\n${people.map((p, i) => `${i + 1}. ${p.name}`).join("\n")}`);
      return true;
    }
    await this.toControlRoom(
      `🔑 Someone just signed out. Who was it?\n${people.map((p, i) => `${i + 1}. ${p.name}`).join("\n")}\n\nReply with the number. Their logins are used for bookings until the end of the shift.`
    );
    console.log(`[login-pool] sign-out: asked the control room who it was (${people.length} people)`);
    return true;
  }

  // "Who just signed out?" waiting for the control room's number.
  // more: everyone asked for was named, a second person's number is still taken.
  private signOutAsk: { people: StaffLogins[]; until: number; senders: string[]; more?: boolean } | null = null;

  /** Tells the connector whose logins are free; never holds up the desk. */
  private tellOffShift(userId: string | undefined, until: number | null): void {
    if (!userId || !this.api.offShift) return;
    void this.api.offShift({ userId, until }).catch((err) => console.error("[login-pool] couldn't save who signed out:", err));
  }

  private async backOnShift(name: string): Promise<void> {
    if (!this.api.offShift) return;
    const person = (await this.staffLogins()).find((p) => firstName(p.name) === firstName(name));
    this.tellOffShift(person && [...person.logins.values()][0]?.userId, null);
  }

  /** Everyone with a saved airline login, with their login for each airline. */
  private async staffLogins(): Promise<StaffLogins[]> {
    const people = new Map<string, StaffLogins>();
    for (const key of LOGIN_KEYS) {
      let list: DeskLogin[] = [];
      try {
        list = await this.api.logins(key);
      } catch (err) {
        console.error(`[login-pool] couldn't load the ${key} logins:`, err);
        continue;
      }
      for (const login of list) {
        const person = people.get(login.userId) ?? { name: login.name, logins: new Map<string, DeskLogin>() };
        person.logins.set(key, login);
        people.set(login.userId, person);
      }
    }
    return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The control room's answer to "Who just signed out?". */
  private async answerSignOut(msg: DeskMessage): Promise<boolean> {
    const ask = this.signOutAsk;
    if (!ask) return false;
    if (Date.now() > ask.until) {
      this.signOutAsk = null;
      return false;
    }
    const typed = firstName(msg.text);
    const named = ask.people.find((p) => typed && firstName(p.name) === typed);
    // "1", or one for each: "1 3", "1, 3", "1 and 3".
    const listed = /^\s*\d{1,2}(?:\s*(?:,|&|and|\s)\s*\d{1,2})+\s*$/i.test(msg.text) ? msg.text.match(/\d+/g)! : [msg.text];
    const numbers = [...new Set(listed.map((t) => chosenNumber(t, ask.people.length)))];
    const chosen = numbers.every((n): n is number => n !== null) ? numbers.map((n) => ask.people[n - 1]) : named ? [named] : [];
    if (chosen.length === 0) return false;
    // Nobody is being asked for: a number is a booking's when one waits for a login.
    if (ask.more && (this.waitingForLogin.length > 0 || chosen.some((p) => this.shiftPicks.some((s) => p.logins.get(LOGIN_KEYS.find((k) => p.logins.has(k))!)?.userId === s.userId)))) return false;
    const left = ask.senders.slice(chosen.length);
    const more = left.length === 0 && !ask.more && chosen.length === 1;
    this.signOutAsk = left.length > 0 || more ? { ...ask, senders: left, more, until: Date.now() + SECOND_SIGN_OUT_TTL_MS } : null;
    for (const person of chosen) await this.useLoginsOf(person, ask.people, more);
    if (left.length > 0) await this.toControlRoom("🔑 And who was the other person that signed out? Reply with their number.");
    return true;
  }

  /**
   * This person's logins for every airline until the shift ends. Two people
   * signing out together: the first one named is used first, the second when
   * the first is on another booking (TDIS, 2026-12-24).
   */
  private async useLoginsOf(person: StaffLogins, people: StaffLogins[], askMore = false): Promise<void> {
    // Just before a shift change counts as the next shift.
    const now = Date.now();
    const until = shiftEnd(new Date(now + 60 * 60_000)).getTime();
    const userId = [...person.logins.values()][0]?.userId;
    if (!userId) return;
    // The others who signed out for this same shift stay ahead; earlier picks go.
    const before = this.shiftPicks.filter((p) => p.out && p.until > now && (p.until === until || now - p.out < SECOND_SIGN_OUT_TTL_MS) && p.userId !== userId);
    this.shiftPicks = [...before.map((p) => ({ ...p, until })), { userId, name: person.name, until, out: now }];
    this.tellOffShift(userId, until);
    if (before.length === 0) this.airlinePicks.clear();
    this.savePicks();
    const used = LOGIN_KEYS.filter((k) => person.logins.has(k)).map(keyName);
    console.log(`[booking-desk] ${person.name}'s logins used until ${lagosTime(until)}${before.length ? ` (choice ${before.length + 1})` : ""}: ${used.join(", ")}`);
    if (before.length > 0) {
      const ahead = before.map((p) => p.name).join(" and ");
      await this.toControlRoom(
        `✅ ${person.name}'s logins are the ${before.length === 1 ? "second" : "next"} choice until ${lagosTime(until)}: used when ${ahead}'s login is on another booking. I only ask for another login when all of them are busy.\n\n` +
          `${person.name}'s airlines: ${used.join(", ")}.`
      );
    } else {
      const missing = LOGIN_KEYS.filter((k) => !person.logins.has(k));
      const owners = (k: string) => people.filter((p) => p.logins.has(k));
      const only = missing.filter((k) => owners(k).length === 1);
      const ask = missing.filter((k) => owners(k).length !== 1);
      await this.toControlRoom(
        `✅ ${person.name}'s logins are used for bookings until ${lagosTime(until)} (end of shift): ${used.join(", ")}.` +
          only.map((k) => `\n${keyName(k)} uses ${owners(k)[0]!.name}'s login, the only one saved.`).join("") +
          (ask.length ? `\nNo login saved for ${ask.map(keyName).join(", ")}: those bookings ask which login.` : "") +
          (askMore ? `\nDid another person sign out too? Reply with their number and theirs is the second choice.` : "") +
          `\nSend "change login" to pick another.`
      );
    }
    // Requests already waiting for a login go ahead on it.
    await this.resumeWaiting();
  }

  /** Reads the request again with the gone flight marked sold out, so the group picks another. */
  private async seatGone(req: DeskRequest): Promise<void> {
    console.log(`[booking-desk] #${req.id} ${req.group}: seat gone on the ${req.flight!.label} flight, offering the others`);
    const next: DeskRequest = {
      ...req,
      id: this.nextId++,
      stage: "reading",
      flight: null,
      returnFlight: null,
      flights: [],
      timer: null,
      reminders: 0,
      offer: undefined,
      ...(req.partly ? { part: req.details! } : {}), // never the ones already held
      // Future Fare looks at several days: that day's flight only, not the same time on the next.
      soldOutTimes: [...(req.soldOutTimes ?? []), req.details?.futureFare ? `${req.details.date} ${req.flight!.departureTime}` : req.flight!.departureTime],
    };
    const current = this.byChat.get(convOf(req));
    if (req.part && current && current !== req && IN_CONVERSATION.has(current.stage)) {
      // The group is being asked about the other booking: this one is next.
      this.parts.set(convOf(req), [...(this.parts.get(convOf(req)) ?? []), { req: next }]);
      return;
    }
    this.byChat.set(convOf(req), next);
    await this.read(next);
    await this.nextPart(convOf(req));
  }

  /** The control room's Overland commands: one person has a security check at a time. */
  private async overlandDesk(msg: DeskMessage, cmd: NonNullable<ReturnType<typeof overlandCommand>>): Promise<void> {
    // The phone number is the reliable part of who it is; the name is what they show.
    const id = msg.senderIds.find((x) => x?.endsWith("@s.whatsapp.net")) ?? msg.senderId;
    const name = msg.senderName?.trim() || id.split("@")[0]!;
    try {
      const done = await this.api.verification!({ ...cmd, ...(cmd.action === "status" ? {} : { staff: { id, name } }) });
      if (cmd.action === "status") {
        const list = (done.bookings ?? []).map((b) => `*${b.status}*${b.pnr ? ` ${b.pnr}` : ""}${b.handler ? ` (${b.handler})` : ""}\n${b.name}, ${b.route}, ${formatDate(b.date)}`);
        await this.toControlRoom(list.length ? `Overland bookings, last 24 hours\n\n${list.join("\n\n")}` : "No Overland bookings in the last 24 hours.");
        return;
      }
      const who = done.handler ?? "Someone else";
      const text = {
        yours: `✋ ${who} has check ${cmd.code}. Please complete it in the Edge window on ${done.worker ?? "the Overland booking computer"}. The booking continues by itself after that.\n\nCan't do it? Send "release ${cmd.code}".`,
        taken: `${who} already has check ${cmd.code}. Please leave it to them.`,
        released: `Check ${cmd.code} is free again. To handle it, send "take ${cmd.code}".`,
        "not-yours": done.handler ? `Check ${cmd.code} is with ${who}, so only they can release it.` : `Nobody has check ${cmd.code}. To handle it, send "take ${cmd.code}".`,
        closed: `Check ${cmd.code} is no longer waiting.`,
      }[done.result ?? "closed"];
      await this.toControlRoom(text);
    } catch (err) {
      await this.toControlRoom(`Overland: that didn't go through (${errorText(err)}). Please try again.`);
    }
  }

  /** Overland's flights are seen only while booking: the group picks from them, or hears there are none. */
  private async overlandAnswer(req: DeskRequest, reason: string): Promise<boolean> {
    const m = /^OVERLAND_(CHOOSE|NONE) (\{.*\})$/s.exec(reason.trim());
    if (!m) return false;
    const d = req.details!;
    const said = JSON.parse(m[2]!) as { leg: "outbound" | "return"; why?: string; asked?: string | null; flights?: { departureTime: string; price: string | null }[] };
    const back = said.leg === "return";
    const route = back ? `${d.destination} → ${d.origin}` : `${d.origin} → ${d.destination}`;
    const date = formatDate((back ? d.returnDate : d.date) ?? null);
    if (m[1] === "NONE") {
      const why = said.why ?? "";
      await this.tell(req, !/^sold out/.test(why) ? say("desk.no_flights", { airline: "Overland", route, date }) : `${say("desk.all_sold_out", { airline: "Overland", route, date })}${why.includes(";") ? `\n\n${why.split(";")[1]!.trim()}` : ""}`);
      return true;
    }
    const flights = (said.flights ?? []).map((f) => ({ departureTime: f.departureTime, label: label12h(f.departureTime), ...(f.price ? { price: f.price } : {}) }));
    const next: DeskRequest = { ...req, id: this.nextId++, stage: "choose", flights, chooseLeg: said.leg, ...(back ? { returnFlight: null } : { flight: null }), timer: null, reminders: 0, offer: undefined };
    const current = this.byChat.get(convOf(req));
    // The group is on another request already: only told, so its answers aren't mixed up.
    if (!(current && current !== req && IN_CONVERSATION.has(current.stage))) this.byChat.set(convOf(req), next);
    const head = said.asked ? say("desk.time_not_available", { time: `${label12h(said.asked)} ${route}`, airline: "Overland" }) : `Overland ${route}, ${date} times:`;
    await this.tell(req, `${head}\n\n${flights.map((f, i) => `${i + 1}. ${flightChoiceLine(f, d.cabin)}`).join("\n")}\n\n${say("desk.r_times_footer")}`);
    this.closeUnanswered(next);
    return true;
  }

  /** Passengers in different cabins: a booking each, all searched at once. */
  private async startParts(req: DeskRequest, requests: DeskRequestDetails[]): Promise<void> {
    console.log(`[booking-desk] #${req.id} ${req.group}: ${requests.length} bookings (${requests.map((r) => `${r.airline} ${r.cabin ?? "ECONOMY"}`).join(", ")})`);
    // Different routes or dates: a multi-city request, each part named by its journey.
    const byLeg = new Set(requests.map((r) => `${r.origin} ${r.destination} ${r.date}`)).size > 1 || undefined;
    // Every journey on one airline that books multi-city as one PNR, for the same people in one cabin: one booking.
    const together =
      byLeg &&
      requests.length <= 4 &&
      requests.every((r) => r.airline && ONE_PNR_MULTI_CITY.has(r.airline) && r.airline === requests[0]!.airline && (r.cabin ?? "ECONOMY") === (requests[0]!.cabin ?? "ECONOMY") && samePeople(r, requests[0]!));
    // Said at once: only one is asked about at a time, and the group took the
    // other for forgotten and sent it again, which dropped the first (TDIS, 2026-12-24).
    if (!byLeg && !req.by) {
      const bookings = requests.map((r, i) => `${i + 1}. ${cabinLabel(r.cabin)}: ${r.passengers.map((p) => passengerLine({ ...r, passengers: [p] })).join(", ")}`).join("\n\n");
      await this.io.sendText(req.chatId, say("desk.several_bookings", { count: requests.length, bookings }));
    }
    const joined: JoinedLegs | null = together ? { picks: [], total: requests.length, failed: false } : null;
    const started = requests.map((r, i) => {
      const part: DeskRequest = { ...req, id: this.nextId++, stage: "reading", part: r, details: r, byLeg, joined: joined ? { group: joined, index: i } : undefined, timer: null, followUp: undefined, usf: req.usf && r.airline === "UNITED" ? true : undefined };
      const result = this.api.check!(r);
      result.catch(() => {}); // told when the booking's turn comes
      return { req: part, result };
    });
    // The ones that need nothing from the group go first, so a question about one never holds up another.
    const ranks = await Promise.all(started.map(({ result }) => result.then((r) => (r.status === "ready" && r.flight.price !== null && r.returnFlight?.price !== null ? 0 : r.status === "choose" || r.status === "ready" ? 2 : 1), () => 1)));
    if (this.byChat.get(convOf(req)) !== req || req.order?.cancelled) return; // replaced by a newer request while searching
    this.parts.set(convOf(req), started.map((p, i) => ({ p, rank: ranks[i] })).sort((a, b) => a.rank - b.rank).map(({ p }) => p));
    this.finish(req);
    await this.nextPart(convOf(req));
  }

  /** Starts the next booking of a split request, unless the group is still being asked about one. */
  private async nextPart(chatId: string): Promise<void> {
    for (;;) {
      const current = this.byChat.get(chatId);
      if (current && IN_CONVERSATION.has(current.stage)) return;
      const next = this.parts.get(chatId)?.shift();
      if (!next) {
        this.parts.delete(chatId);
        return;
      }
      this.byChat.set(chatId, next.req);
      await this.read(next.req, next.result);
    }
  }

  /** A message to the group about this request; one of several says which. */
  private async tell(req: DeskRequest, text: string): Promise<void> {
    if (req.by) {
      await this.tellPrivately(req, text);
      return;
    }
    await this.io.sendText(req.chatId, req.part ? `${partLine(req.details ?? req.part, req.byLeg)}\n${text}` : text);
  }

  /** What a "copy" request is called in the private chat: a reply to a question is matched by it. */
  private copyHead(req: DeskRequest): string {
    return `Request ${req.id} — ${req.group.replace(/\*/g, "")}`;
  }

  private async tellPrivately(req: DeskRequest, text: string): Promise<void> {
    const d = req.details;
    const about = d ? [passengerLine(d), d.origin && d.destination ? `${d.origin} to ${d.destination}` : "", d.date ? shortDate(d.date) : "", req.part && !req.byLeg ? cabinLabel(d.cabin) : ""].filter(Boolean).join(", ") : "";
    const full = `*${this.copyHead(req)}*\n${about ? `${about}\n` : ""}\n${text}`;
    const by = req.by!;
    for (const chat of [by.chat, ...by.ids.filter((id) => id !== by.chat)]) {
      try {
        await this.io.sendText(chat, full);
        by.chat = chat; // the one that works is used from now on
        return;
      } catch (err) {
        console.error(`[booking-desk] #${req.id}: private message failed (${chat.split("@")[1]}): ${errorText(err)}`);
      }
    }
    await this.toControlRoom(`⚠️ I couldn't message the person who replied "copy" privately. Please follow this up:\n\n${full}`);
  }

  /** A private question nobody answers in an hour is closed, and they are told. */
  private closeUnanswered(req: DeskRequest): void {
    if (!req.by) return;
    if (req.timer) clearTimeout(req.timer);
    req.timer = setTimeout(() => {
      if ((req.stage !== "details" && req.stage !== "choose" && req.stage !== "cabin") || this.byChat.get(convOf(req)) !== req) return;
      this.drop(req);
      void this.tellPrivately(req, "Closed: no answer for an hour. Nothing was booked. Reply *copy* to the request in the group to start again.")
        .then(() => this.nextPart(convOf(req)))
        .catch((err) => console.error("[booking-desk] closing an unanswered request failed:", err));
    }, COPY_ANSWER_MS);
  }

  private copying = new Set<string>(); // requests "copy" is being started on now

  /**
   * "copy" replying to a booking request (TDIS, 2026-12-25): booked like a B,
   * with nothing said in the group. Anything else tagged is left alone.
   */
  private async startCopy(msg: DeskMessage): Promise<boolean> {
    const id = msg.quoted?.messageId;
    if (!msg.isGroup || !id || !this.controlRoom.get() || msg.chatId === this.controlRoom.get()) return false;
    if (!mayBeRequest(msg.quoted!.text)) return false;
    const ids = personIds([msg.senderId, ...msg.senderIds]);
    // Only waiting for this person's answer: "copy" again starts it afresh, and asks again (TDIS, 2026-12-26).
    const waiting = [...this.byChat.values()].find((r) => r.by && r.order?.ids.has(id) && ["details", "choose", "cabin"].includes(r.stage) && r.by.ids.some((i) => ids.includes(i)));
    if (waiting && !waiting.joined && !this.copying.has(id) && !this.parts.has(convOf(waiting))) {
      console.log(`[booking-desk] copy again in ${msg.chatId}: #${waiting.id} was waiting for an answer, started afresh`);
      this.forgetCopy(waiting);
    }
    // Being booked, booked, or failed and with the control room: a second "copy" is only talk.
    if (this.copying.has(id) || (this.orders.get(id) ?? []).some((o) => this.stillCounts(o))) {
      console.log(`[booking-desk] copy in ${msg.chatId}: that request is taken already`);
      return true;
    }
    // Their @lid first: WhatsApp refused the phone number ("bad-request", 2026-12-25).
    const by: CopyBy = { chat: ids.find((i) => i.endsWith("@lid")) ?? plainId(msg.senderId), ids };
    this.copying.add(id);
    try {
      return await this.startFromReply({ ...msg, text: "B" }, false, by, true);
    } finally {
      this.copying.delete(id);
    }
  }

  private stillCounts(order: DeskOrder): boolean {
    if (order.cancelled) return false;
    const mine = (r: DeskRequest) => r.order === order;
    return (
      !!order.booked ||
      order.jobs.size > 0 ||
      [...this.byChat.values(), ...this.waitingForLogin, ...this.poolQueue, ...this.failures.map((f) => f.req)].some(mine) ||
      [...this.parts.values()].some((list) => list.some((p) => mine(p.req)))
    );
  }

  /** "copy" on something that isn't a request: as if it was never sent. */
  private forgetCopy(req: DeskRequest): void {
    this.drop(req);
    const order = req.order;
    if (order) {
      order.cancelled = true;
      for (const id of order.ids) {
        const left = (this.orders.get(id) ?? []).filter((o) => o !== order);
        if (left.length > 0) this.orders.set(id, left);
        else {
          this.orders.delete(id);
          this.bySource.delete(id);
          this.replyChain.delete(id);
        }
      }
    }
  }

  /** An answer, in their private chat, to a question about a request they said "copy" to. */
  private async answerCopy(msg: DeskMessage): Promise<boolean> {
    if (msg.isGroup) return false;
    const ids = personIds([msg.chatId, msg.senderId, ...msg.senderIds]);
    const open = [...this.byChat.values()].filter((r) => r.by && (r.stage === "details" || r.stage === "choose" || r.stage === "cabin") && r.by.ids.some((i) => ids.includes(i)));
    const head = COPY_HEAD.exec(msg.quoted?.text ?? "")?.[1];
    if (!head && (open.length === 0 || msg.quoted)) return false;
    // Another command ("Q ...", "B ...", "R ..."), or a flight for a private reschedule.
    if (/^\s*(?:q|quote|b|r|x|d|mb|draft|open|bot)\b/i.test(msg.text)) return false;
    if (!head && this.timeChoices.has(msg.chatId)) return false;
    const answers = open.some((r) => asksNin(r.missing) && hasNin(msg.text)) || isCancelCommand(msg.text) || isOnlyTime(msg.text) || /^\s*\d{1,2}\s*[.)]?\s*$/.test(msg.text) || looksLikeDetails(msg.text);
    const req = head ? open.find((r) => this.copyHead(r) === head) : open.length === 1 ? open[0] : undefined;
    if (!req) {
      if (!answers) return false;
      await this.io.sendText(
        msg.chatId,
        head
          ? "That request is no longer waiting for an answer."
          : `${open.length} requests are waiting for your answer. Please reply (swipe) on the question you are answering:\n\n${open.map((r) => `• ${this.copyHead(r)}`).join("\n")}`
      );
      return true;
    }
    if (isCancelCommand(msg.text)) {
      await this.cancelOrders([req.order!], msg.chatId);
      await this.io.sendText(msg.chatId, `Cancelled: ${this.copyHead(req)}.`);
      return true;
    }
    const handled = await this.answerOpen(msg, req, !!head);
    if (this.parts.has(convOf(req))) await this.nextPart(convOf(req));
    return handled;
  }

  /** Starts waiting requests that now have a free login. */
  private async drainPool(): Promise<void> {
    for (const req of [...this.poolQueue]) {
      const login = this.freeLogin(req);
      if (!login) continue;
      this.poolQueue = this.poolQueue.filter((r) => r !== req);
      await this.runWith(req, login, false);
    }
  }

  /** A signed-out staff member's login for this request, one not already booking. */
  private freeLogin(req: DeskRequest): DeskLogin | null {
    const airline = req.details!.airline!;
    return this.pool!.free(req.logins).find((l) => !(this.busyLogins.get(`${l.userId}:${airline}`) ?? 0)) ?? null;
  }

  /** Questions in the control room that a bare "yes" would answer. */
  questionsWaiting(): number {
    return this.payments.waiting() + this.freeChanges.filter((f) => Date.now() - f.at < FREE_CHANGE_TTL_MS).length;
  }

  /** Handles a message if it belongs to the booking desk. Returns true when it did. */
  async handle(msg: DeskMessage): Promise<boolean> {
    if (msg.quoted) msg = { ...msg, quoted: { ...msg.quoted, text: withoutTimeLimit(msg.quoted.text) } };
    const handled = await this.handleMessage(msg);
    if (this.parts.has(msg.chatId)) await this.nextPart(msg.chatId);
    return handled;
  }

  private async handleMessage(msg: DeskMessage): Promise<boolean> {
    if (await this.handlePool(msg)) return true;
    if (isCancelCommand(msg.text) && (await this.cancelOrder(msg))) return true;
    if (isCopyCommand(msg.text) && msg.quoted) return this.startCopy(msg);
    if (await this.answerCopy(msg)) return true;
    const room = this.controlRoom.get();
    if (room && msg.chatId === room && (await this.answerPayment(msg))) return true;

    // "reset" in the control room (TDIS, 2026-12-17): the failed booking is
    // started again from the beginning, with a fresh airline login.
    if (room && msg.chatId === room && isChangeLogin(msg.text)) {
      await this.changeLogin(msg.text);
      return true;
    }
    if (room && msg.chatId === room && isResetCommand(msg.text)) {
      await this.reset(msg);
      return true;
    }
    const overland = room && msg.chatId === room && this.api.verification ? overlandCommand(msg.text, msg.quoted?.text) : null;
    if (overland) {
      await this.overlandDesk(msg, overland);
      return true;
    }
    // "daily report" / "daily report 21 Dec" in the control room.
    if (room && msg.chatId === room && this.api.craneDailyReport && isDailyReportCommand(msg.text)) {
      const day = readReportDay(msg.text);
      if (!day) {
        await this.io.sendText(msg.chatId, 'Which day? e.g. "daily report 21 Dec" (no day: yesterday).');
        return true;
      }
      await this.io.sendText(msg.chatId, `Getting the Daily Report for ${shortDate(day)} from Air Peace, Aero, Ibom and Arik. This takes a few minutes.`);
      void this.dailyReport(day, false);
      return true;
    }

    if (msg.isGroup && /^\s*set\s+control\s+room\s*$/i.test(msg.text)) {
      const ok = this.controlRoom.set(msg.chatId, msg.senderIds);
      await this.io.sendText(msg.chatId, ok ? say("desk.control_room_set") : say("desk.control_room_not_admin"));
      return true;
    }

    // "Q USF ..." (TDIS, 2026-12-17): the USF fares go to the control room
    // only, never to the group it was asked in.
    if (isUsfQuote(msg.text)) {
      void this.usfQuote(msg);
      return true;
    }

    // "open tkt" (with the PNR, or replying to the ticket): open a ValueJet ticket.
    if (isOpenTicketTrigger(msg.text)) {
      await this.startOpen(msg);
      return true;
    }

    // "rebook" or "reinstate" replying to the ticket: an expired hold booked again.
    // Only on a real reply (messageId): the word alone, even after a ticket, is chat (TDIS, 2026-12-26).
    if (this.api.rebookOf && msg.quoted?.messageId && isRebookTrigger(msg.text)) {
      await this.startRebook(msg);
      return true;
    }

    // A correction replying to an earlier "R ...": same ticket, the reply's
    // details replace the earlier ones ("R" optional: "22 Dec", "R 3pm").
    const earlierR = msg.quoted?.messageId ? this.rescheduleBySource.get(msg.quoted.messageId) : undefined;
    if (earlierR && (isRescheduleTrigger(msg.text) || hasBookingDetails(msg.text))) {
      await this.startReschedule(msg, earlierR);
      return true;
    }

    // "MB ..." (TDIS, 2026-12-19): watch a sold-out flight, book it when a seat opens.
    if (this.watcher && (await this.handleMonitor(msg))) return true;

    // "R <route> <date> <time>" replying to a ticket: reschedule it (United, Enugu Air, XeJet, Rano).
    if (isRescheduleTrigger(msg.text) && msg.quoted) {
      await this.startReschedule(msg);
      return true;
    }

    // A request replying to another message (TDIS, 2026-12-14/15):
    //  - a bare "B" replying to the details: book those;
    //  - "B <changes>" replying to an earlier request, a ticket or an ID card,
    //    or just the changes replying to an earlier "B ...": the earlier
    //    details (names as written on the ticket/ID) with the reply's
    //    details replacing them.
    // Works in any group, the control room included.
    if (msg.quoted && (isBareTrigger(msg.text) || isBookingTrigger(msg.text) || this.isChangesToRequest(msg))) {
      if (await this.startFromReply(msg)) return true;
      if (isBareTrigger(msg.text)) return false;
    }
    if (isBookingTrigger(msg.text)) {
      await this.start(msg);
      return true;
    }

    // A flight picked for a reschedule: its number or its time ("2", "7:30am", "730").
    const choice = this.timeChoices.get(msg.chatId);
    if (choice && Date.now() - choice.at < TIME_CHOICE_TTL_MS) {
      const pick = pickListed(msg.text, choice.times);
      if (pick && "unsure" in pick) {
        await this.askWhich(msg.chatId, pick.unsure, choice.times);
        return true;
      }
      if (pick) {
        this.timeChoices.delete(msg.chatId);
        const time = choice.times[pick.index];
        choice.req.time = time;
        if (choice.req.change) choice.req.change.time = time;
        await this.io.sendText(msg.chatId, say("desk.ack"));
        const busyKey = `${choice.login.userId}:${choice.req.details!.airline}`;
        this.busyLogins.set(busyKey, (this.busyLogins.get(busyKey) ?? 0) + 1);
        void this.runReschedule(choice.req, choice.login).finally(() => {
          this.release(busyKey);
        });
        return true;
      }
    } else if (choice) {
      this.timeChoices.delete(msg.chatId);
    }

    if (room && msg.chatId === room && (await this.handleControlRoom(msg))) return true;

    const open = this.byChat.get(msg.chatId);
    return open ? this.answerOpen(msg, open) : false;
  }

  /** A message while this request waits for its details, flight or class. replied: it answers the question for sure. */
  private async answerOpen(msg: DeskMessage, open: DeskRequest, replied = false): Promise<boolean> {
    const asksCount = open.stage === "details" && !!open.missing?.some((m) => /\bpax"/.test(m));
    const asksAges = open.stage === "details" && !!open.missing?.some((m) => /"all adults"/.test(m));
    const alone = asksCount ? bareCount(msg.text) : null;
    const said = alone ? `${Number(alone)} pax` : msg.text.trim();
    if (
      open.stage === "details" &&
      (!!open.by || msg.senderId === open.senderId || (!!open.customerId && msg.senderId === open.customerId)) &&
      msg.text.trim() &&
      !isChatter(msg.text) &&
      (replied || looksLikeDetails(msg.text) || (asksNin(open.missing) && hasNin(said)) || (asksCount && isPaxCount(said)) || (asksAges && isAllAdults(said)))
    ) {
      // Only a message that fills in something counts: the rest of the chat
      // (staff asking the customer, "copy", times) is left alone, with no
      // "Copy" and no second "Please send" (TDIS, 2026-12-18).
      open.followUp = { text: open.text, ...(open.changes ? { changes: open.changes } : {}), answers: open.answers };
      open.asked ??= { text: open.text, changes: open.changes };
      open.answers = [...(open.answers ?? []), said];
      // A date to replace, not to add to: under the old one, the old one could be read again (TDIS, 2026-12-26).
      if (open.missing?.some((m) => /has passed|before the departure|12 months ahead/.test(m))) open.changes = [open.changes, said].filter(Boolean).join(CHANGE_SEPARATOR);
      else if (open.changes) open.changes = `${open.changes}\n${said}`;
      else open.text = `${open.text}\n${said}`;
      await this.read(open);
      return true;
    }
    if (open.stage === "cabin" && open.offer) {
      const n = chosenNumber(msg.text, 2);
      if (!n) return false;
      if (n === 2) {
        // Disregard: nothing more is said or booked.
        this.drop(open);
        return true;
      }
      const offer = open.offer;
      open.offer = undefined;
      if (open.timer) clearTimeout(open.timer);
      open.timer = null;
      if (offer.kind === "class") {
        open.details = { ...open.details!, cabin: offer.cabin.cabin };
      } else {
        // Book only the leg with seats, as a one-way booking.
        const d = open.details!;
        if (offer.keep === "return") {
          open.details = { ...d, origin: d.destination, destination: d.origin, date: d.returnDate ?? d.date, time: d.returnTime ?? null, returnDate: null, returnTime: null };
          open.flight = open.returnFlight;
        } else {
          open.details = { ...d, returnDate: null, returnTime: null };
        }
        open.returnFlight = null;
      }
      await Promise.all([this.io.sendText(msg.chatId, say("desk.ack")), this.askControlRoom(open)]);
      return true;
    }
    if (open.stage === "choose") {
      const pick = pickListed(msg.text, open.flights.map((f) => f.departureTime));
      if (pick && "unsure" in pick) {
        await this.askWhich(msg.chatId, pick.unsure, open.flights.map((f) => f.label), open);
        return true;
      }
      if (pick) {
        const picked = open.flights[pick.index];
        await this.io.sendText(msg.chatId, say("desk.ack"));
        if (open.chooseLeg === "return") {
          open.returnFlight = picked;
          await this.proceed(open);
        } else if (open.details?.returnDate) {
          open.flight = picked;
          await this.read(open); // now the return flight
        } else {
          open.flight = picked;
          await this.proceed(open);
        }
        return true;
      }
    }
    return false;
  }

  // "B ..." requests by the messages they came from, for "C".
  private orders = new Map<string, DeskOrder[]>();

  private newOrder(messageIds: (string | null | undefined)[]): DeskOrder {
    const own = messageIds.filter((id): id is string => !!id);
    // A correction of a correction: C on any of the earlier messages finds it too.
    const ids = new Set([...own, ...own.flatMap((id) => (this.orders.get(id) ?? []).flatMap((o) => [...o.ids]))]);
    const order: DeskOrder = { cancelled: false, ids, jobs: new Set(), stopped: new Set() };
    for (const id of ids) this.orders.set(id, [...(this.orders.get(id) ?? []), order]);
    while (this.orders.size > 500) this.orders.delete(this.orders.keys().next().value!);
    return order;
  }

  /**
   * "C" replying to a B (TDIS, 2026-12-24): a mistake. It is dropped wherever
   * it has got to, and nothing is said in the group. A booking the airline is
   * already saving, or has saved, goes on and its itinerary is sent as usual.
   */
  private async cancelOrder(msg: DeskMessage): Promise<boolean> {
    const orders = (msg.quoted?.messageId && this.orders.get(msg.quoted.messageId)) || [];
    if (orders.length === 0) return false;
    await this.cancelOrders(orders, msg.chatId);
    return true;
  }

  private async cancelOrders(orders: DeskOrder[], from: string): Promise<void> {
    const mine = (r: DeskRequest | undefined): r is DeskRequest => !!r?.order && orders.includes(r.order);
    for (const order of orders) order.cancelled = true;
    this.failures = this.failures.filter((f) => !mine(f.req)); // "reset" doesn't bring it back
    for (const [chatId, parts] of this.parts) this.parts.set(chatId, parts.filter((p) => !mine(p.req)));
    const asked = this.waitingForLogin.filter(mine);
    for (const req of new Set([...asked, ...this.poolQueue.filter(mine), ...[...this.byChat.values()].filter(mine)])) {
      if (req.stage === "booking") continue; // stopped below, or let through
      if (req.joined) req.joined.group.failed = true; // its other journeys go too, quietly
      this.drop(req);
    }
    const jobs = orders.flatMap((o) => [...o.jobs].map((id) => this.stopJob(o, id)));
    const stopped = await Promise.all(jobs);
    console.log(`[booking-desk] C in ${from}: ${stopped.length ? `${stopped.filter(Boolean).length} of ${stopped.length} running booking(s) stopped` : "nothing was running at the airline"}`);
    // The control room was asked for a login: its next number is for another request.
    for (const p of this.payments.remove((w) => mine(w.req))) await this.toControlRoom(`${PAY_HEAD} ${p.ref} was cancelled by the group. Nothing was bought.`);
    for (const req of asked) await this.toControlRoom(`Cancelled by the group, no login needed:\n${this.requestSummary(req)}`);
  }

  /** True when the booking was stopped before the airline was asked for it. */
  private async stopJob(order: DeskOrder, jobId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const stopped = (await this.api.cancel?.(jobId)) ?? false;
        if (stopped) order.stopped.add(jobId);
        return stopped;
      } catch (err) {
        console.error(`[booking-desk] couldn't cancel job ${jobId}:`, err);
      }
    }
    return false; // it goes on, and is sent when it's done
  }

  /** The reply fits more than one listed flight: asked, never guessed. */
  private async askWhich(chatId: string, indexes: number[], labels: string[], req?: DeskRequest): Promise<void> {
    const text = say("desk.which_flight", { flights: indexes.map((i) => `${i + 1}. ${labels[i]}`).join("\n") });
    if (req?.by) await this.tellPrivately(req, text);
    else await this.io.sendText(chatId, text);
  }

  /** Just new details (a date, time, route, airline or name) replying to an earlier "B ..." request. */
  private isChangesToRequest(msg: DeskMessage): boolean {
    if (!msg.quoted || isBookingTrigger(msg.text) || isBareTrigger(msg.text)) return false;
    if (msg.quoted.messageId && this.replyChain.has(msg.quoted.messageId)) return hasBookingDetails(msg.text);
    const original = (msg.quoted.messageId && this.bySource.get(msg.quoted.messageId)) || msg.quoted.text;
    return !!original && isBookingTrigger(original) && hasBookingDetails(msg.text);
  }

  /** A message was edited in WhatsApp: a later "B" on it books what it says now (TDIS, 2027-01-02). */
  edited(messageId: string, text: string, by: string | null): void {
    if (!text.trim()) return;
    this.edits.delete(messageId);
    this.edits.set(messageId, { text: withoutTimeLimit(text), by });
    if (this.edits.size > 500) this.edits.delete(this.edits.keys().next().value!);
  }

  /** The edited text of a message, only when its own sender edited it (when both are known the same way). */
  private editOf(messageId: string | null | undefined, sender?: string | null): string | null {
    const e = messageId ? this.edits.get(messageId) : undefined;
    if (!e) return null;
    const kind = (id: string) => id.split("@")[1];
    if (e.by && sender && kind(e.by) === kind(sender) && plainId(e.by) !== plainId(sender)) return null;
    return e.text;
  }

  /** A B built from the message replied to (text, or a ticket/ID picture's names) plus the reply's changes. */
  private async startFromReply(msg: DeskMessage, monitor = false, by?: CopyBy, gate = false): Promise<boolean> {
    // Only a correction, to a request started with "copy": it stays as quiet.
    if (!by && !monitor && msg.quoted?.messageId && !isBareTrigger(msg.text) && !isBookingTrigger(msg.text)) by = this.orders.get(msg.quoted.messageId)?.at(-1)?.by;
    // An earlier "MB ..." is read like the same "B ...".
    // What the tagged message says now: its edit, else the text that came with the tag.
    const quoted = { ...msg.quoted!, text: monitorToBooking(this.editOf(msg.quoted!.messageId, msg.quoted!.senderId) ?? msg.quoted!.text) };
    const earlier = quoted.messageId ? this.replyChain.get(quoted.messageId) : undefined;
    const chain = earlier && this.chainNow(earlier, quoted.text);
    const newChanges = isBareTrigger(msg.text) ? "" : isBookingTrigger(msg.text) ? stripTrigger(msg.text).trim() : msg.text.trim();
    if (chain) {
      // Replying to an earlier reply: its request, with this reply's changes last.
      const changes = newChanges ? [...chain.changes, newChanges] : chain.changes;
      await this.start({ ...msg, text: `B ${chain.base}`, messageId: quoted.messageId, ownId: msg.messageId }, changes.join(CHANGE_SEPARATOR) || undefined, monitor, by);
      this.remember(msg.messageId, { base: chain.base, changes, source: chain.source });
      return true;
    }
    const stored = quoted.messageId ? this.bySource.get(quoted.messageId) : undefined;
    // The text kept from the first B is only for a tag that came without any: it may have been edited since.
    const original = (quoted.text?.trim() || stored || "").trim();
    const changes = newChanges;
    const parts = original && !isBareTrigger(original) ? [isBookingTrigger(original) ? stripTrigger(original).trim() : original] : [];
    // A ticket, itinerary or ID card picture: its passengers, exactly as written.
    if (msg.quotedMedia && this.api.readNames) {
      const media = await msg.quotedMedia().catch(() => null);
      const names = media ? await this.api.readNames(media).catch(() => [] as string[]) : [];
      if (names.length > 0) parts.push(names.join("\n"));
    }
    const base = parts.filter(Boolean).join("\n");
    if (!base) return false;
    await this.start({ ...msg, text: `B ${base}`, messageId: quoted.messageId ?? msg.messageId, ownId: msg.messageId }, changes || undefined, monitor, by, gate);
    if (changes) this.remember(msg.messageId, { base, changes: [changes], source: quoted.messageId });
    return true;
  }

  /** An earlier "B <changes>" reply as it stands now: that reply, or the request under it, may have been edited since. */
  private chainNow(chain: { base: string; changes: string[]; source?: string | null }, text: string) {
    const own = (isBookingTrigger(text) ? stripTrigger(text) : isBareTrigger(text) ? "" : text).trim();
    const changes = own && own !== chain.changes.at(-1) ? [...chain.changes.slice(0, -1), own] : chain.changes;
    const source = this.editOf(chain.source);
    const base = source ? monitorToBooking(source) : null;
    return { ...chain, changes, base: base && !isBareTrigger(base) ? (isBookingTrigger(base) ? stripTrigger(base).trim() : base.trim()) : chain.base };
  }

  private remember(messageId: string | null, entry: { base: string; changes: string[]; source?: string | null }): void {
    if (!messageId) return;
    this.replyChain.set(messageId, entry);
    if (this.replyChain.size > 500) this.replyChain.delete(this.replyChain.keys().next().value!);
  }

  private async start(msg: DeskMessage, changes?: string, monitor = false, by?: CopyBy, gate = false): Promise<void> {
    if (!this.controlRoom.get()) {
      await this.io.sendText(msg.chatId, say("desk.not_set_up"));
      return;
    }
    const order = monitor ? undefined : this.newOrder([msg.messageId, msg.ownId]); // "MB stop" ends a watch
    if (order && by) order.by = by;
    // The same request, started with "copy" before: this replaces it, asked about or waiting for a login.
    const again = (r: DeskRequest) => !!r.conv && !!msg.messageId && !!r.order?.ids.has(msg.messageId) && r.stage !== "booking" && r.stage !== "done";
    for (const [conv, list] of this.parts) if (list.some((p) => again(p.req))) this.parts.delete(conv);
    for (const r of new Set([...this.byChat.values(), ...this.waitingForLogin].filter(again))) this.drop(r);
    if (!by) {
      this.parts.delete(msg.chatId);
      // A split request's other bookings still waiting for a login are replaced too.
      for (const r of this.waitingForLogin.filter((r) => r.part && !r.conv && r.chatId === msg.chatId)) this.drop(r);
      const previous = this.byChat.get(msg.chatId);
      if (previous && previous.stage !== "booking" && previous.stage !== "done") this.drop(previous);
    }
    const id = this.nextId++;

    console.log(`[booking-desk] ${monitor ? "MB" : by ? "copy" : "B"} in ${msg.chatId}${changes ? " (reply with changes)" : ""}`);
    const req: DeskRequest = {
      id,
      kind: "book",
      order,
      ...(by ? { by, conv: `copy:${id}`, gate } : {}),
      pnr: null,
      chatId: msg.chatId,
      group: msg.isGroup ? await this.io.groupName(msg.chatId).catch(() => "a group") : "a private chat",
      contactDefaults: msg.isGroup && this.io.groupDescription ? await this.io.groupDescription(msg.chatId).catch(() => "") : "",
      changes,
      senderId: msg.senderId,
      customerId: msg.quoted?.senderId && msg.quoted.senderId !== msg.senderId ? msg.quoted.senderId : null,
      sourceMessageId: msg.messageId,
      // USF is read as United (the flights and fares are United's).
      text: isUsfBooking(msg.text) ? stripTrigger(msg.text).replace(/^usf\b/i, "United") : stripTrigger(msg.text),
      ...(isUsfBooking(msg.text) ? { usf: true } : {}),
      ...(monitor ? { monitor: true } : {}),
      stage: "reading",
      details: null,
      flights: [],
      flight: null,
      returnFlight: null,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
    };
    if (msg.messageId) this.bySource.set(msg.messageId, msg.text);
    if (this.bySource.size > 500) this.bySource.delete(this.bySource.keys().next().value!);
    this.byChat.set(convOf(req), req);
    if (by) {
      await this.read(req);
      return;
    }
    // "Copy" goes out while the request is read: the group's pause doesn't
    // hold up the control room (messages to one chat still keep their order).
    const ack = this.io.sendText(msg.chatId, say("desk.ack"));
    await this.read(req);
    await ack;
  }

  private async read(req: DeskRequest, searched?: Promise<ReadResult>): Promise<void> {
    if (req.order?.cancelled) {
      this.drop(req);
      return;
    }
    req.stage = "reading";
    if (!req.part) this.latestInChat.set(convOf(req), Math.max(this.latestInChat.get(convOf(req)) ?? 0, req.id));
    let result: ReadResult;
    // Two cabins named: the reader says whether that is two bookings.
    const asked = req.asked ?? { text: req.text, changes: req.changes };
    const known = req.part ?? req.saved;
    const mixed = !!this.api.check && !known && !req.monitor && (cabinsIn(`${req.text}\n${req.changes ?? ""}`).length > 1 || splitLegs(asked.text) !== null);
    const split = mixed ? { text: asked.text, ...(asked.changes ? { changes: asked.changes } : {}), ...(req.answers ? { answers: req.answers.join("\n") } : {}) } : undefined;
    try {
      result = known
        ? await (searched ?? this.api.check!(known, { departureTime: req.flight?.departureTime, soldOutTimes: req.soldOutTimes }))
        : split
        ? await this.api.read(req.text, req.flight?.departureTime, req.contactDefaults || undefined, req.changes, req.soldOutTimes, split)
        : req.soldOutTimes?.length
        ? await this.api.read(req.text, req.flight?.departureTime, req.contactDefaults || undefined, req.changes, req.soldOutTimes)
        : req.changes
          ? await this.api.read(req.text, req.flight?.departureTime, req.contactDefaults || undefined, req.changes)
          : await this.api.read(req.text, req.flight?.departureTime, req.contactDefaults || undefined);
    } catch (err) {
      if (req.order?.cancelled) return;
      console.error(`[booking-desk] #${req.id} ${req.group}: read failed:`, err);
      await this.toControlRoom(say("desk.read_failed", { group: req.group, error: errorText(err) }));
      this.drop(req);
      // "reset" reads it again (TDIS, 2026-12-21: a reset after this booked an older request instead).
      this.rememberFailure(req);
      return;
    }
    if (this.byChat.get(convOf(req)) !== req) {
      console.log(`[booking-desk] #${req.id} ${req.group}: replaced by a newer request while reading, dropped`);
      return;
    }
    if (req.gate) {
      req.gate = false;
      if (result.status === "missing" && result.missing.some((m) => /^(?:route \(|passenger name|travel date$)/.test(m))) {
        console.log(`[booking-desk] #${req.id} ${req.group}: "copy" on a message without ${result.missing.join(", ")}, not a request`);
        this.forgetCopy(req);
        return;
      }
    }
    const followUp = req.followUp;
    req.followUp = undefined;
    if (followUp && result.status === "missing" && sameItems(result.missing, req.missing ?? [])) {
      // The message filled in nothing: forget it. What is still needed is said
      // once per request, so staff don't think the bot has stopped; after that,
      // and when only the airline is missing, it stays quiet (TDIS, 2026-12-20).
      req.text = followUp.text;
      req.changes = followUp.changes;
      req.answers = followUp.answers;
      req.stage = "details";
      const remind = !req.remindedMissing && !(result.missing.length === 1 && result.missing[0] === "airline");
      console.log(`[booking-desk] #${req.id} ${req.group}: follow-up filled in nothing, ${remind ? "reminded" : "ignored"}`);
      this.closeUnanswered(req);
      if (remind) {
        req.remindedMissing = true;
        await (req.by ? this.tellPrivately.bind(this, req) : this.io.sendText.bind(this.io, req.chatId))(say("desk.still_missing", { items: result.missing.map((m) => `• ${m}`).join("\n") }));
      }
      return;
    }
    if (result.status === "missing" && result.missing.some((m) => /^airline\s+—/.test(m))) {
      // An airline the bot doesn't book: nothing more is said (TDIS, 2026-12-18).
      // A new B naming one it books starts again.
      console.log(`[booking-desk] #${req.id} ${req.group}: names an airline we don't book, dropped quietly`);
      this.drop(req);
      return;
    }
    if (followUp) await this.io.sendText(req.by?.chat ?? req.chatId, say("desk.ack"));
    if (result.status === "split") {
      await this.startParts(req, result.requests);
      return;
    }
    console.log(`[booking-desk] #${req.id} ${req.group}: read -> ${result.status}${"missing" in result && Array.isArray(result.missing) ? " (" + result.missing.join(", ") + ")" : ""}`);
    req.details = result.request;
    const airline = AIRLINE_NAMES[result.request.airline ?? ""] ?? result.request.airline ?? "";

    if (result.status === "missing") {
      req.stage = "details";
      req.missing = result.missing;
      const ask =
        result.missing.length === 1 && result.missing[0] === "airline"
          ? say("desk.ask_airline")
          : say("desk.missing", { items: result.missing.map((m) => `• ${m}`).join("\n") });
      if (req.by) await this.tellPrivately(req, ask);
      else await this.io.sendText(req.chatId, ask);
      this.closeUnanswered(req);
      return;
    }
    if (req.monitor && airline === "Overland") {
      await this.tell(req, "Monitor & book isn't available on Overland. Send the request with B to book it on hold.");
      this.drop(req);
      return;
    }
    if (req.monitor && (await this.readMonitor(req, result))) return;
    if (result.status === "none") {
      const back = result.leg === "return";
      const r = result.request;
      await this.tell(
        req,
        result.lastDate
          ? say("desk.no_future_fare", { airline, route: `${r.origin} → ${r.destination}`, from: formatDate(r.date), to: formatDate(result.lastDate) })
          : result.soldOut
          ? say("desk.all_sold_out", {
              airline,
              route: back ? `${r.destination} → ${r.origin}` : `${r.origin} → ${r.destination}`,
              date: formatDate((back ? r.returnDate : r.date) ?? null),
            })
          : back
          ? say("desk.no_return_flights", { airline, route: `${r.destination} → ${r.origin}`, date: formatDate(r.returnDate ?? null) })
          : say("desk.no_flights", { airline, route: `${r.origin} → ${r.destination}`, date: formatDate(r.date) })
      );
      this.drop(req);
      return;
    }
    if (result.status === "error") {
      await this.toControlRoom(say("desk.search_failed", { airline, group: req.group, error: result.message }));
      this.rememberFailure(req); // "reset" searches it again (TDIS, 2026-12-21)
      this.drop(req);
      return;
    }
    if (result.status === "choose") {
      req.stage = "choose";
      req.flights = result.flights;
      req.chooseLeg = result.leg ?? "outbound";
      if (result.flight) req.flight = result.flight;
      const which = req.chooseLeg === "return" ? `return (${result.request.destination} → ${result.request.origin}, ${formatDate(result.request.returnDate ?? null)}) ` : "";
      // Sold out / no seats at the asked time: said so, then what's available with prices (TDIS, 2026-12-17).
      const head = result.soldOut
        ? say("desk.time_sold_out", { time: `${result.soldOut}${which ? " " + which.trim() : ""}`, airline })
        : result.askedTime
          ? say("desk.time_not_available", { time: `${result.askedTime}${which ? " " + which.trim() : ""}`, airline })
          : `${airline} ${which}times:`;
      await this.tell(
        req,
        `${result.request.futureFare ? `Future Fare, ${formatDate(result.request.date)}\n\n` : ""}${head}\n\n${result.flights.map((f, i) => `${i + 1}. ${flightChoiceLine(f, req.chooseLeg === "return" ? (result.request.returnCabin ?? result.request.cabin) : result.request.cabin)}`).join("\n")}\n\n${say("desk.r_times_footer")}`
      );
      this.closeUnanswered(req);
      return;
    }
    // Round trips come back here after the outbound pick: keep that pick (with its fare).
    if (!req.flight || req.flight.departureTime !== result.flight.departureTime) req.flight = result.flight;
    req.returnFlight = result.returnFlight ?? null;
    await this.proceed(req);
  }

  /**
   * The flight is picked. When the asked cabin has no seats on it but another
   * cabin has, the group is asked first ("No economy seats on the 7:10pm.
   * Premium is available at ₦140,000, can I proceed?"); YES books that cabin.
   */
  private async proceed(req: DeskRequest): Promise<void> {
    const f = req.flight;
    const back = req.returnFlight;
    const d = req.details!;
    if (req.monitor && f) {
      if (isFull(f) || (back && isFull(back))) {
        req.details = { ...d, time: f.departureTime, ...(back ? { returnTime: back.departureTime } : {}) };
        req.exact = { out: f.departureTime, back: back?.departureTime ?? null };
        await this.askControlRoom(req);
        return;
      }
      req.monitor = false; // seats are open already: an ordinary booking
    }
    const asked = CABIN_WORDS[d.cabin ?? "ECONOMY"] ?? "economy";
    // Round trip with one leg sold out in the asked class: offer the other leg alone.
    if (f && back && d.returnDate && (f.price === null) !== (back.price === null)) {
      const keep = f.price === null ? "return" : "outbound";
      const out = { route: `${d.origin} → ${d.destination}`, date: formatDate(d.date), time: f.label };
      const ret = { route: `${d.destination} → ${d.origin}`, date: formatDate(d.returnDate), time: back.label };
      const sold = keep === "outbound" ? `The return ${ret.route} on ${ret.date}` : `The outbound ${out.route} on ${out.date}`;
      const kept = keep === "outbound" ? `the outbound: ${out.route}, ${out.date}, ${out.time}` : `the return: ${ret.route}, ${ret.date}, ${ret.time}`;
      await this.offer(req, { kind: "leg", keep }, say("desk.leg_offer", { sold_leg: sold, asked, keep: kept }));
      return;
    }
    // One way, asked class sold out: offer the next class.
    if (f && !d.returnDate && f.price === null && f.offer) {
      await this.offer(req, { kind: "class", cabin: f.offer }, say("desk.cabin_offer", { asked, time: f.label, offer: f.offer.name, price: `${f.offer.price}${seatsLeftText(f.offer.seatsLeft)}` }));
      return;
    }
    await this.askControlRoom(req);
  }

  /** Asks the group (1 book, 2 disregard); no answer in OFFER_TIMEOUT_MS drops it quietly. */
  private async offer(req: DeskRequest, offer: NonNullable<DeskRequest["offer"]>, text: string): Promise<void> {
    req.stage = "cabin";
    req.offer = offer;
    await this.tell(req, text);
    if (req.by) {
      this.closeUnanswered(req);
      return;
    }
    if (req.timer) clearTimeout(req.timer);
    req.timer = setTimeout(() => {
      if (req.stage !== "cabin") return;
      this.drop(req);
      void this.nextPart(convOf(req)).catch((err) => console.error("[booking-desk] starting the next booking failed:", err));
    }, OFFER_TIMEOUT_MS);
  }

  /**
   * One journey of a multi-city request has its flight: kept until every
   * journey has one, then all are booked as one request (one PNR).
   */
  private async joinLeg(req: DeskRequest): Promise<void> {
    const { group, index } = req.joined!;
    this.finish(req);
    if (group.failed) return;
    group.picks[index] = { details: req.details!, flight: req.flight! };
    const picks = group.picks.filter(Boolean) as { details: DeskRequestDetails; flight: DeskFlight }[];
    console.log(`[booking-desk] #${req.id} ${req.group}: journey ${index + 1} of ${group.total} picked (${req.flight!.departureTime})`);
    if (picks.length < group.total) return;
    const first = picks[0]!;
    const legs = picks.map((p) => ({ origin: p.details.origin!, destination: p.details.destination!, date: p.details.date!, time: p.flight.departureTime }));
    const whole: DeskRequest = { ...req, id: this.nextId++, part: undefined, byLeg: undefined, joined: undefined, stage: "reading", details: { ...first.details, legs }, flight: first.flight, returnFlight: null, timer: null };
    console.log(`[booking-desk] #${whole.id} ${req.group}: multi-city, one booking (${legs.map((l) => `${l.origin}-${l.destination} ${l.date} ${l.time}`).join(", ")})`);
    this.byChat.set(convOf(req), whole);
    await this.askControlRoom(whole);
  }

  private requestSummary(req: DeskRequest): string {
    if (req.kind === "open") return `🎫 ValueJet open ticket — ${req.group}\nPNR: ${req.pnr}`;
    if (req.kind === "reschedule") {
      const c = req.change!;
      const to = [c.newRoute ? c.route : null, shortDate(c.date), c.time].filter(Boolean).join(", ");
      return `🔁 ${AIRLINE_NAMES[req.details!.airline ?? ""] ?? req.details!.airline} rescheduling — ${req.group}\nChange to: ${to}`;
    }
    const d = req.details!;
    if (req.byHand && !req.saved) {
      const leg = (from: string | null, to: string | null, date: string | null | undefined, time: string | null | undefined) => `${from} → ${to} · ${formatDate(date ?? null)}${time ? ` · ${label12h(time)}` : ""}`;
      return [
        `🔁 ${AIRLINE_NAMES[d.airline ?? ""] ?? d.airline} rebook request — ${req.group}`,
        `Expired PNR: ${req.byHand.pnr} (booked by hand)`,
        ...(d.origin ? [leg(d.origin, d.destination, d.date, d.time)] : []),
        ...(d.returnDate ? [`${leg(d.destination, d.origin, d.returnDate, d.returnTime)} (return)`] : []),
        ...(req.byHand.ticket.surnames?.length ? [[...new Set(req.byHand.ticket.surnames)].join(", ")] : []),
      ].join("\n");
    }
    const airline = req.usf ? "United USF" : AIRLINE_NAMES[d.airline ?? ""] ?? d.airline;
    const anyTime = (t: string | null | undefined) => (req.monitor ? (t ? label12h(t) : "any time") : "");
    return [
      `${req.monitor ? "👀" : req.rebook ? "🔁" : "📋"} ${airline} ${req.monitor ? "monitor & book" : req.rebook ? "rebook" : "booking"} request — ${req.group}`,
      ...(req.rebook ? [req.rebook.samePnr ? `Expired PNR: ${req.rebook.pnr}` : `Expired PNR: ${req.rebook.pnr} (new booking)`] : []),
      ...(d.legs?.length
        ? d.legs.map((l, i) => `${i + 1}. ${l.origin} → ${l.destination} · ${formatDate(l.date)} · ${l.time ? label12h(l.time) : "any time"}`)
        : [`${d.origin} → ${d.destination} · ${formatDate(d.date)} · ${req.flight?.label ?? anyTime(d.time)}`]),
      ...(d.returnDate ? [`${d.destination} → ${d.origin} · ${formatDate(d.returnDate)} · ${req.returnFlight?.label ?? anyTime(d.returnTime)} (return)`] : []),
      ...(d.returnDate && d.returnCabin && d.returnCabin !== d.cabin
        ? [`Outbound ${cabinLabel(d.cabin)}, return ${cabinLabel(d.returnCabin)}`]
        : d.cabin && d.cabin !== "ECONOMY"
          ? [cabinLabel(d.cabin)]
          : []),
      passengerLine(d),
    ].join("\n");
  }

  private loginList(req: DeskRequest): string {
    return say("desk.choose_login", { logins: req.logins.map((l, i) => `${i + 1}. ${l.name}`).join("\n") });
  }

  private async askControlRoom(req: DeskRequest): Promise<void> {
    if (req.joined) {
      await this.joinLeg(req);
      return;
    }
    const airline = req.details!.airline!;
    req.second = false;
    if (req.picked) {
      const login = req.picked; // picked already, to read the PNR
      req.picked = undefined;
      await this.runWith(req, login, false);
      return;
    }
    try {
      req.logins = await this.api.logins(req.usf ? "UNITED_USF" : airline);
    } catch (err) {
      if (req.order?.cancelled) return;
      await this.toControlRoom(say("desk.logins_failed", { airline: AIRLINE_NAMES[airline] ?? airline, error: errorText(err) }));
      this.drop(req);
      return;
    }
    if (req.order?.cancelled) {
      this.drop(req);
      return;
    }
    req.allLogins = req.logins;
    if (req.logins.length === 0) {
      await this.toControlRoom(
        say("desk.no_logins", { summary: this.requestSummary(req), airline: AIRLINE_NAMES[airline] ?? airline, group: req.group })
      );
      this.drop(req);
      return;
    }
    // A private chat always asks the control room, under a warning, so staff
    // can disregard what they didn't start (TDIS, 2026-12-18).
    if (isPrivate(req)) {
      req.stage = "login";
      req.reminders = 0;
      this.waitingForLogin.push(req);
      await this.toControlRoom(`${say("desk.private_caution", { sender: privateSender(req) })}\n\n${this.requestSummary(req)}\n\n${this.loginList(req)}`);
      console.log(`[booking-desk] #${req.id} private chat: sent to the control room`);
      this.scheduleReminder(req);
      return;
    }
    // Only one login for this airline (TDIS, 2026-12-17): no approval asked,
    // it books straight away; problems still go to the control room.
    if (req.logins.length === 1) {
      await this.runWith(req, req.logins[0], false);
      return;
    }
    const held = this.heldLogin(req);
    if (held) {
      await this.useOrAskSecond(req, held);
      return;
    }
    req.stage = "login";
    req.reminders = 0;
    this.waitingForLogin.push(req);
    await this.toControlRoom(`${this.requestSummary(req)}\n\n${this.loginList(req)}`);
    console.log(`[booking-desk] #${req.id} ${req.group}: sent to the control room (${req.logins.length} logins)`);
    this.scheduleReminder(req);
  }

  private scheduleReminder(req: DeskRequest): void {
    if (req.timer) clearTimeout(req.timer);
    req.timer = setTimeout(() => {
      void this.remind(req);
    }, REMINDER_MS);
  }

  private async remind(req: DeskRequest): Promise<void> {
    if (req.stage !== "login") return;
    req.reminders++;
    if (req.reminders <= 2) {
      await this.toControlRoom(`⏰ Reminder ${req.reminders}/2\n${this.requestSummary(req)}\n\n${this.loginList(req)}`);
      this.scheduleReminder(req);
      return;
    }
    await this.toControlRoom(say("desk.no_login_picked", { summary: this.requestSummary(req), group: req.group }));
    this.drop(req);
  }

  private async handleControlRoom(msg: DeskMessage): Promise<boolean> {
    if (await this.answerFreeChange(msg)) return true;
    if (await this.answerSignOut(msg)) return true;
    const req = this.waitingForLogin[0];
    if (!req) return false;
    if (/^\s*disregard\s*[.!]?\s*$/i.test(msg.text)) {
      // Nothing is booked and nothing is said to the chat it came from.
      this.drop(req);
      await this.toControlRoom(`Disregarded: ${req.group}.`);
      return true;
    }
    const n = chosenNumber(msg.text, req.logins.length);
    if (!n) return false;
    const login = req.logins[n - 1];
    this.waitingForLogin.shift();
    if (req.timer) clearTimeout(req.timer);
    req.timer = null;
    // Kept for every booking, on every airline, until the shift ends (not a private chat's).
    if (isPrivate(req)) {
      await this.runWith(req, login, true);
      return true;
    }
    this.addPick(this.loginKey(req), login);
    await this.runWith(req, login, true);
    // Others already waiting go ahead on it too, or ask for a second account.
    await this.resumeWaiting();
    return true;
  }

  /** Books with the picked login; when it's on another booking, asks for a second account. */
  private async useOrAskSecond(req: DeskRequest, held: { login: DeskLogin; until: number; busy: boolean }): Promise<void> {
    const all = req.allLogins ?? req.logins;
    const others = all.filter((l) => !this.isBusy(l, req));
    if (held.busy && others.length > 0 && !req.monitor) {
      if (req.second) return; // asked already
      req.second = true;
      req.logins = others;
      req.stage = "login";
      req.reminders = 0;
      if (!this.waitingForLogin.includes(req)) this.waitingForLogin.push(req);
      this.scheduleReminder(req);
      console.log(`[booking-desk] #${req.id} ${req.group}: ${held.login.name}'s login is busy, asking for a second account`);
      await this.toControlRoom(`${this.requestSummary(req)}\n\n${held.login.name}'s login is on another booking. Pick a second account.\n${this.loginList(req)}`);
      return;
    }
    this.waitingForLogin = this.waitingForLogin.filter((r) => r !== req);
    if (req.timer) clearTimeout(req.timer);
    req.timer = null;
    // Quiet: once a login is picked, the control room isn't told of each
    // booking on it (TDIS, 2026-12-19). Failures and the free reschedule's
    // Y/N confirmation are still sent.
    await this.runWith(req, held.login, false);
  }

  /** After a pick, or when a login is free again: the requests that can now go ahead do. */
  private async resumeWaiting(): Promise<void> {
    for (const req of [...this.waitingForLogin]) {
      if (isPrivate(req) || !this.waitingForLogin.includes(req)) continue;
      const held = this.heldLogin(req);
      if (held) await this.useOrAskSecond(req, held);
    }
  }

  /** A booking on this login is over. */
  private release(busyKey: string): void {
    const left = (this.busyLogins.get(busyKey) ?? 1) - 1;
    if (left > 0) this.busyLogins.set(busyKey, left);
    else this.busyLogins.delete(busyKey);
    void this.resumeWaiting().catch((err) => console.error("[booking-desk] resuming waiting requests failed:", err));
  }

  private isBusy(login: DeskLogin, req: DeskRequest): boolean {
    return (this.busyLogins.get(`${login.userId}:${req.details!.airline!}`) ?? 0) > 0;
  }

  /** The picks that count for this airline now, first choice first. */
  private picksFor(key: string): ShiftPick[] {
    const now = Date.now();
    this.shiftPicks = this.shiftPicks.filter((p) => p.until > now);
    const own = this.airlinePicks.get(key);
    if (own && own.until <= now) this.airlinePicks.delete(key);
    return this.airlinePicks.get(key)?.picks ?? this.shiftPicks;
  }

  private savePicks(): void {
    try {
      this.pickStore?.save({ shift: this.shiftPicks, airlines: Object.fromEntries(this.airlinePicks) });
    } catch (err) {
      console.error("[booking-desk] couldn't save the picked login:", err);
    }
  }

  private addPick(key: string, login: DeskLogin): void {
    const picks = this.picksFor(key);
    if (picks.some((p) => p.userId === login.userId)) return;
    const until = shiftEnd().getTime();
    picks.push({ userId: login.userId, name: login.name, until });
    this.savePicks();
    const where = this.airlinePicks.has(key) ? keyName(key) : "every airline";
    console.log(`[booking-desk] ${login.name}'s login picked for ${where} until ${lagosTime(until)}${picks.length > 1 ? ` (choice ${picks.length})` : ""}`);
  }

  /** Which airline login a request needs (USF has its own). */
  private loginKey(req: DeskRequest): string {
    return req.usf ? "UNITED_USF" : req.details!.airline!;
  }

  /** The picked login to use: the first one not on another booking, else the first one (busy). */
  private heldLogin(req: DeskRequest): { login: DeskLogin; until: number; busy: boolean } | null {
    const all = req.allLogins ?? req.logins;
    const held = this.picksFor(this.loginKey(req)).flatMap((p) => {
      const login = all.find((l) => l.userId === p.userId);
      return login ? [{ login, until: p.until, busy: this.isBusy(login, req) }] : [];
    });
    return held.find((h) => !h.busy) ?? held[0] ?? null;
  }

  /** "change login" (all airlines) or "change login United": the next booking asks again. */
  private async changeLogin(text: string): Promise<void> {
    const named = /usf/i.test(text) ? "UNITED_USF" : /\boverland\b/i.test(text) ? "OVERLAND" : airlineInText(text);
    const had = named ? this.picksFor(named).length > 0 : LOGIN_KEYS.some((k) => this.picksFor(k).length > 0);
    if (named) this.airlinePicks.set(named, { picks: [], until: shiftEnd().getTime() });
    else {
      this.shiftPicks = [];
      this.airlinePicks.clear();
    }
    this.savePicks();
    await this.toControlRoom(
      had
        ? `OK — the next ${named ? `${keyName(named)} ` : ""}booking asks for a login again. Bookings already running finish on the old login.`
        : "No login is picked right now; the next booking asks for one."
    );
  }

  /** Books (or changes) with this login; announce: say "On it" in the control room. */
  private async runWith(req: DeskRequest, login: DeskLogin, announce: boolean): Promise<void> {
    if (req.order?.cancelled) {
      this.drop(req);
      return;
    }
    if (req.monitor) {
      if (announce) await this.toControlRoom("On it");
      await this.beginWatch(req, login);
      return;
    }
    req.stage = "booking";
    const airline = req.details!.airline!;
    const busyKey = `${login.userId}:${airline}`;
    const busy = this.busyLogins.get(busyKey) ?? 0;
    if (announce) {
      await this.toControlRoom(busy > 0 ? `On it — ${login.name}'s login is on another booking, this one is next.` : "On it");
    }
    console.log(`[booking-desk] #${req.id} ${req.group}: ${req.kind} with ${login.name}'s login${announce ? "" : " (the only one, no approval asked)"}`);

    this.busyLogins.set(busyKey, busy + 1);
    if (req.byHand && !req.saved) {
      void this.readByHand(req, login)
        .catch((err) => {
          console.error(`[booking-desk] #${req.id} reading ${req.byHand!.pnr} failed:`, err);
          return false;
        })
        .then(async (ok) => {
          this.release(busyKey);
          if (!ok) this.finish(req);
          else if (req.rebook!.samePnr) await this.askControlRoom(req);
          else await this.read(req);
        })
        .catch((err) => console.error(`[booking-desk] #${req.id} rebook failed:`, err));
      return;
    }
    void (req.kind === "open" ? this.runOpen(req, login) : req.kind === "reschedule" ? this.runReschedule(req, login) : this.bookAll(req, login)).finally(() => {
      this.release(busyKey);
      this.finish(req);
    });
  }

  /**
   * Books everyone, splitting when the cheapest fare is short of seats (TDIS
   * rules): the passengers that fit on the cheapest fare first, then the rest
   * on the next fare, each with its own screenshot and price. When the cabin
   * itself is short, nothing more is booked and the customer is asked to
   * readjust the request.
   */
  private async bookAll(req: DeskRequest, login: DeskLogin): Promise<void> {
    const everyone = req.details!.passengers.length;
    const most = mostPerBooking(req.details!);
    const childAlone = CHILD_ALONE.has(req.details!.airline ?? "");
    let rest = req.details!.passengers;
    let seats = most; // how many the next booking takes
    let split = false; // once split, every screenshot says how many it holds (TDIS, 2026-12-22)
    const names = () => rest.map((p) => `${p.firstName} ${p.lastName}`).join(", ");
    while (rest.length > 0) {
      const { group, left } = takeSeats(rest, seats, childAlone);
      if (left.length > 0) split = true;
      const outcome = await this.bookGroup(req, login, group, split);
      if (outcome === "done") {
        rest = left;
        seats = most;
        if (req.order?.cancelled) return; // too late for this one; the others aren't booked
        // From here on the request is only about the others, so "reset" or
        // another time never books the ones already held again.
        if (rest.length > 0) {
          req.details = { ...req.details!, passengers: rest };
          req.partly = true;
        } else if (req.watch) this.watcher?.remove(req.watch.id);
        continue;
      }
      if (outcome === "cancelled") return;
      if (typeof outcome === "object" && outcome.kind === "pay") {
        if (req.watch) this.watcher?.remove(req.watch.id);
        await this.askPayment({ req: { ...req, watch: undefined, details: { ...req.details!, passengers: group } }, login, left, split }, outcome.total);
        return;
      }
      if (outcome === "failed") {
        // Failed for another reason: the control room has it, nothing is tried again by itself.
        if (rest.length < everyone) await this.toControlRoom(`${req.group}: the other passengers are held. Not booked yet: ${names()}.`);
        if (req.watch) this.watcher?.remove(req.watch.id);
        return;
      }
      if (req.watch && (outcome === "gone" || outcome.kind === "cabin")) {
        await this.watchOn(req, rest, outcome);
        return;
      }
      if (outcome === "gone") return;
      if (outcome.kind === "cabin") {
        const cabin = outcome.cabin.toLowerCase();
        const head =
          outcome.count > 0
            ? `Only ${outcome.count} passenger${outcome.count === 1 ? "" : "s"} available on ${cabin} on this flight.`
            : `No ${cabin} seats left on this flight.`;
        const notBooked = rest.length < everyone ? `\nNot booked yet: ${names()}.` : "";
        await this.tell(req, say("desk.cabin_short", { head, not_booked: notBooked }));
        return;
      }
      // split: book the ones that fit on the cheapest fare, then go on with the rest.
      // No "booking the N first" message any more (TDIS, 2026-12-22): the bookings
      // go on until everyone is booked, each screenshot with its own count.
      // Always fewer than were just tried, so it can't go round and round.
      const tried = group.filter((p) => p.type !== "INFANT").length;
      seats = Math.min(outcome.count, tried - 1);
      const fewer = takeSeats(rest, seats, childAlone).group.filter((p) => p.type !== "INFANT").length < tried;
      if (seats < 1 || !fewer) {
        await this.toControlRoom(say("desk.seats_changed", { group: req.group }));
        return;
      }
      split = true;
    }
  }

  /**
   * "rebook" replying to a ticket the bot booked, once its time limit has
   * passed (TDIS, 2026-12-26). Air Peace, Aero, Ibom, Arik and ValueJet: the
   * flight goes back on the same PNR. The others: a new booking from the saved
   * details. Not expired yet: "Ticket still valid till ...", nothing is done.
   */
  /** "rebook" on a ticket the bot didn't book: a login is picked, then the PNR is read with it (readByHand). */
  private async startByHand(msg: DeskMessage, group: string, pnr: string, ticket: TicketRead | null, cabin: Cabin | null): Promise<void> {
    if (!ticket || ticket.pnr.toUpperCase() !== pnr.toUpperCase()) {
      await this.io.sendText(msg.chatId, say("desk.rebook_need_picture", { pnr }));
      return;
    }
    const airline = ticket.airline;
    if (!canReadPnr(airline)) {
      await this.io.sendText(msg.chatId, say("desk.rebook_not_found", { pnr }));
      return;
    }
    const flights = eachFlightOnce(ticket.flights);
    if (!cabin && (!flights.length || flights.some((f) => !cabinOf(airline, f)))) {
      await this.io.sendText(msg.chatId, say("desk.rebook_which_cabin", { pnr }));
      return;
    }
    const [out, back] = flights;
    const previous = this.byChat.get(msg.chatId);
    if (previous && previous.stage !== "booking" && previous.stage !== "done") this.drop(previous);
    const req: DeskRequest = {
      id: this.nextId++,
      kind: "book",
      order: this.newOrder([msg.messageId]),
      pnr: null,
      byHand: { pnr, ticket, cabin },
      chatId: msg.chatId,
      group,
      senderId: msg.senderId,
      sourceMessageId: msg.messageId,
      text: msg.text,
      stage: "reading",
      // For the control room's question; the booking uses what the PNR says.
      details: { airline, origin: out?.from ?? null, destination: out?.to ?? null, date: out?.date ?? null, time: out?.time ?? null, returnDate: back?.date ?? null, returnTime: back?.time ?? null, passengers: [], phone: null, email: null },
      flights: [],
      flight: null,
      returnFlight: null,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
    };
    this.byChat.set(msg.chatId, req);
    this.latestInChat.set(convOf(req), Math.max(this.latestInChat.get(convOf(req)) ?? 0, req.id));
    await this.askControlRoom(req);
  }

  /** The PNR read on the airline's site. True: the request is ready and goes on; false: it ended here, and why was said. */
  private async readByHand(req: DeskRequest, login: DeskLogin): Promise<boolean> {
    const { pnr, ticket, cabin } = req.byHand!;
    const airline = req.details!.airline!;
    let site: PnrOnSite;
    try {
      site = await this.api.pnrOnSite!({ userId: login.userId, airline, pnr });
    } catch (err) {
      if (!req.order?.cancelled) await this.toControlRoom(say("desk.rebook_failed", { pnr, group: req.group, error: errorText(err) }));
      return false;
    }
    if (req.order?.cancelled) return false;
    if (site.passengers.length && ticket.surnames?.length && !onTicket(site.passengers, ticket.surnames)) {
      await this.toControlRoom(say("desk.rebook_failed", { pnr, group: req.group, error: "the names on that PNR aren't the ones on the tagged ticket. Nothing was booked" }));
      return false;
    }
    const answer = handRequest(airline, site, ticket.flights, cabin);
    console.log(`[booking-desk] #${req.id} rebook ${pnr} (booked by hand): ${answer.status}${answer.status === "need" ? ` (${answer.missing.length} missing)` : ""}`);
    if (answer.status !== "ready") {
      const text =
        answer.status === "valid"
          ? stillValid(answer.until)
          : answer.status === "need"
            ? say("desk.rebook_need_details", { pnr, items: answer.missing.map((m) => `• ${m}`).join("\n") })
            : answer.status === "cabin"
              ? say("desk.rebook_which_cabin", { pnr })
              : say("desk.rebook_cant", { pnr, reason: REBOOK_NO[answer.status] });
      await this.io.sendText(req.chatId, text);
      return false;
    }
    const d = answer.request;
    req.details = d;
    req.saved = d;
    req.rebook = { pnr, samePnr: answer.samePnr, oldTotal: ticket.amount ?? null, byHand: true };
    req.picked = login;
    if (answer.samePnr) {
      req.flight = sameFlight(d.time);
      return true;
    }
    if (this.byChat.get(convOf(req)) !== req) {
      // Its flight still has to be searched, and the chat has moved on to a newer request.
      await this.toControlRoom(say("desk.rebook_failed", { pnr, group: req.group, error: "a newer request came in the group meanwhile. Tag the ticket and reply rebook again" }));
      return false;
    }
    return true;
  }

  private async startRebook(msg: DeskMessage): Promise<void> {
    let pnr = taggedPnr(msg.quoted!.text);
    if (!pnr && !msg.quotedMedia) return; // no ticket on the tagged message: people talking
    if (!this.controlRoom.get()) {
      await this.io.sendText(msg.chatId, say("desk.not_set_up"));
      return;
    }
    const ack = this.io.sendText(msg.chatId, say("desk.ack"));
    ack.catch(() => {});
    let ticket: TicketRead | null = null;
    const readTicket = async () => {
      const media = msg.quotedMedia ? await msg.quotedMedia().catch(() => null) : null;
      return media ? await this.api.readPnr(media).catch(() => null) : null;
    };
    if (!pnr) {
      ticket = await readTicket();
      pnr = ticket?.pnr ?? null;
    }
    await ack.catch(() => {});
    if (!pnr) {
      await this.io.sendText(msg.chatId, say("desk.rebook_need_pnr"));
      return;
    }
    const group = msg.isGroup ? await this.io.groupName(msg.chatId).catch(() => "a group") : "a private chat";
    let found: RebookLookup;
    try {
      found = await this.api.rebookOf!(pnr);
    } catch (err) {
      await this.toControlRoom(say("desk.rebook_failed", { pnr, group, error: errorText(err) }));
      return;
    }
    console.log(`[booking-desk] rebook ${pnr} in ${group}: ${found.status}${found.status === "no" ? ` (${found.reason})` : ""}`);
    if (found.status === "valid") {
      await this.io.sendText(msg.chatId, stillValid(found.until));
      return;
    }
    const cabin = rebookCabin(msg.text);
    if (found.status === "no" && found.reason === "not_found" && this.api.pnrOnSite) {
      await this.startByHand(msg, group, pnr, ticket ?? (await readTicket()), cabin);
      return;
    }
    if (found.status === "no") {
      await this.io.sendText(msg.chatId, found.reason === "not_found" ? say("desk.rebook_not_found", { pnr }) : say("desk.rebook_cant", { pnr, reason: REBOOK_NO[found.reason] }));
      return;
    }
    const d = found.request;
    if (cabin && cabin !== (d.cabin ?? "ECONOMY")) {
      await this.io.sendText(msg.chatId, say("desk.rebook_cant", { pnr, reason: `it was booked in ${(d.cabin ?? "ECONOMY").toLowerCase()}. For another cabin, reply *B* to the request` }));
      return;
    }
    const previous = this.byChat.get(msg.chatId);
    if (previous && previous.stage !== "booking" && previous.stage !== "done") this.drop(previous);
    const req: DeskRequest = {
      id: this.nextId++,
      kind: "book",
      order: this.newOrder([msg.messageId]),
      pnr: null,
      rebook: { pnr, samePnr: found.samePnr, oldTotal: found.oldTotal },
      saved: d,
      ...(found.usf ? { usf: true } : {}),
      chatId: msg.chatId,
      group,
      senderId: msg.senderId,
      sourceMessageId: msg.messageId,
      text: msg.text,
      stage: "reading",
      details: d,
      flights: [],
      flight: null,
      returnFlight: null,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
    };
    this.byChat.set(msg.chatId, req);
    // Same PNR: the flight is looked up while rebooking. Multi-city: booked as it was.
    if (found.samePnr || d.legs?.length || !this.api.check) {
      req.flight = sameFlight(d.time);
      req.returnFlight = d.returnDate ? sameFlight(d.returnTime) : null;
      this.latestInChat.set(convOf(req), Math.max(this.latestInChat.get(convOf(req)) ?? 0, req.id));
      await this.askControlRoom(req);
      return;
    }
    await this.read(req); // a new booking: its flight is searched first, as for any B
  }

  private async startOpen(msg: DeskMessage): Promise<void> {
    if (!this.controlRoom.get()) {
      await this.io.sendText(msg.chatId, say("desk.not_set_up"));
      return;
    }
    // ValueJet only: on the other airlines a ticket can't be opened, so the
    // staff answer those themselves and the bot stays quiet.
    const words = `${msg.text}\n${msg.quoted?.text ?? ""}`;
    let airline: string | null = airlineInText(words);
    if (airline && airline !== "VALUEJET") return;
    let pnr = pnrIn(stripOpenTicketTrigger(msg.text)) ?? (msg.quoted ? pnrIn(msg.quoted.text) : null);
    if (!pnr && msg.quotedMedia) {
      const media = await msg.quotedMedia().catch(() => null);
      const read = media ? await this.api.readPnr(media).catch(() => null) : null;
      if (read) {
        pnr = read.pnr;
        airline = airline ?? read.airline;
      }
    }
    if (!airline && pnr) airline = await this.api.airlineOf(pnr).catch(() => null);
    if (airline !== "VALUEJET") {
      console.log(`[booking-desk] open tkt in ${msg.chatId}: not a ValueJet ticket (${airline ?? "airline unknown"}${pnr ? `, ${pnr}` : ""}) — left to the staff`);
      return;
    }
    if (!pnr) {
      await this.io.sendText(msg.chatId, say("desk.open_need_pnr"));
      return;
    }
    const previous = this.byChat.get(msg.chatId);
    if (previous && previous.stage !== "booking" && previous.stage !== "done") this.drop(previous);
    const req: DeskRequest = {
      id: this.nextId++,
      kind: "open",
      pnr,
      chatId: msg.chatId,
      group: msg.isGroup ? await this.io.groupName(msg.chatId).catch(() => "a group") : "a private chat",
      senderId: msg.senderId,
      sourceMessageId: msg.messageId,
      text: msg.text,
      stage: "reading",
      details: { airline: "VALUEJET", origin: null, destination: null, date: null, time: null, passengers: [], phone: null, email: null },
      flights: [],
      flight: null,
      returnFlight: null,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
    };
    this.byChat.set(msg.chatId, req);
    await this.io.sendText(msg.chatId, say("desk.ack"));
    await this.askControlRoom(req);
  }

  private async startReschedule(msg: DeskMessage, earlier?: EarlierReschedule): Promise<void> {
    if (!this.controlRoom.get()) {
      await this.io.sendText(msg.chatId, say("desk.not_set_up"));
      return;
    }
    if (earlier) {
      const ack = this.io.sendText(msg.chatId, say("desk.ack"));
      ack.catch(() => {});
      await this.reschedule(msg, earlier.pnr, earlier.airline, earlier.surnames, earlier.flights, earlier.ask, ack);
      return;
    }
    const quotedText = msg.quoted?.text ?? "";
    let airline: string | null = airlineInText(`${quotedText}\n${msg.text}`);
    let pnr = pnrIn(quotedText);
    let surnames: string[] = [];
    let flights: TicketRead["flights"] = flightsInText(quotedText);
    if (airline === "VALUEJET") {
      console.log(`[booking-desk] R in ${msg.chatId}: ValueJet ticket, left to the staff`);
      return; // ValueJet changes are done by the staff
    }
    // "Copy" straight away: reading the ticket picture takes a while. Later
    // messages to this chat still go out after it, in order.
    const ack = this.io.sendText(msg.chatId, say("desk.ack"));
    ack.catch(() => {});
    if (msg.quotedMedia) {
      const media = await msg.quotedMedia().catch(() => null);
      const read = media ? await this.api.readPnr(media).catch(() => null) : null;
      if (read) {
        // The ticket picture itself wins over its caption.
        pnr = read.pnr;
        airline = read.airline ?? airline;
        surnames = read.surnames ?? [];
        if (read.flights?.length) flights = read.flights;
      }
    }
    if (!pnr) {
      await this.io.sendText(msg.chatId, say("desk.r_no_pnr"));
      return;
    }
    if (!airline) airline = await this.api.airlineOf(pnr).catch(() => null);
    if (airline === "VALUEJET") {
      console.log(`[booking-desk] R in ${msg.chatId}: ValueJet ticket, left to the staff`);
      return; // ValueJet changes are done by the staff
    }
    if (!airline || !RESCHEDULE_AIRLINES.includes(airline)) {
      await this.io.sendText(msg.chatId, say("desk.r_which_airline", { pnr }));
      return;
    }
    await this.reschedule(msg, pnr, airline, surnames, flights, null, ack);
  }

  /** Reads the change asked (on top of an earlier "R ..." when correcting one) and sends it to the control room. */
  private async reschedule(
    msg: DeskMessage,
    pnr: string,
    airline: string,
    surnames: string[],
    flights: TicketRead["flights"],
    earlierAsk: RescheduleAsk | null,
    ack: Promise<void> // "Copy", already on its way
  ): Promise<void> {
    let ask: RescheduleAsk;
    try {
      ask = await this.api.readReschedule(msg.text, earlierAsk);
    } catch (err) {
      await this.io.sendText(msg.chatId, errorText(err));
      return;
    }
    console.log(`[booking-desk] R in ${msg.chatId}: ${pnr} to ${ask.origin && ask.destination ? `${ask.origin}-${ask.destination}` : "the ticket's own route (none written)"} ${ask.date} ${ask.time ?? ""}`);
    if (msg.messageId) {
      this.rescheduleBySource.set(msg.messageId, { pnr, airline, surnames, flights, ask });
      if (this.rescheduleBySource.size > 500) this.rescheduleBySource.delete(this.rescheduleBySource.keys().next().value!);
    }
    // "Same route, same time": the ticket's own, for the flight being changed.
    const flight = flights.length > 1 && ask.leg === "return" ? flights[flights.length - 1] : flights[0];
    const change: RescheduleChange = {
      date: ask.date,
      time: ask.time ?? (ask.sameTime ? flight?.time ?? null : null),
      route: ask.origin && ask.destination ? `${ask.origin}-${ask.destination}` : flight ? `${flight.from}-${flight.to}` : null,
      newRoute: !!(ask.origin && ask.destination),
      surnames,
    };
    const previous = this.byChat.get(msg.chatId);
    if (previous && previous.stage !== "booking" && previous.stage !== "done") this.drop(previous);
    const req: DeskRequest = {
      id: this.nextId++,
      kind: "reschedule",
      pnr,
      change,
      chatId: msg.chatId,
      group: msg.isGroup ? await this.io.groupName(msg.chatId).catch(() => "a group") : "a private chat",
      senderId: msg.senderId,
      sourceMessageId: msg.messageId,
      // A correction: the whole change written out, as the airline step reads it again.
      text: earlierAsk ? rescheduleText(ask) : msg.text,
      stage: "reading",
      details: { airline, origin: null, destination: null, date: null, time: null, passengers: [], phone: null, email: null },
      flights: [],
      flight: null,
      returnFlight: null,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
    };
    this.byChat.set(msg.chatId, req);
    await ack.catch(() => {});
    await this.askControlRoom(req);
  }

  /** "Y" / "N" (optionally with the PNR) in the control room, answering a free change. */
  private async answerFreeChange(msg: DeskMessage): Promise<boolean> {
    this.freeChanges = this.freeChanges.filter((f) => Date.now() - f.at < FREE_CHANGE_TTL_MS);
    const m = /^\s*(y|yes|n|no)\b\s*([A-Za-z0-9]{6})?\s*$/i.exec(msg.text);
    if (!m || !this.freeChanges.length) return false;
    const pnr = m[2]?.toUpperCase();
    const index = pnr ? this.freeChanges.findIndex((f) => f.req.pnr === pnr) : this.freeChanges.length - 1;
    if (index < 0) return false;
    const [{ req, login }] = this.freeChanges.splice(index, 1);
    if (/^n/i.test(m[1])) {
      await this.toControlRoom(say("desk.free_aborted"));
      return true;
    }
    await this.toControlRoom(say("desk.free_on_it"));
    const busyKey = `${login.userId}:${req.details!.airline}`;
    this.busyLogins.set(busyKey, (this.busyLogins.get(busyKey) ?? 0) + 1);
    void this.runReschedule(req, login, true).finally(() => {
      this.release(busyKey);
    });
    return true;
  }

  private async runReschedule(req: DeskRequest, login: DeskLogin, confirmFree = false): Promise<void> {
    try {
      const done = await this.api.reschedule({
        userId: login.userId,
        airline: req.details!.airline ?? "",
        pnr: req.pnr!,
        text: req.text,
        confirmFree,
        ...(req.time ? { time: req.time } : {}),
      });
      this.io.record?.({ kind: "reschedule", airline: req.details!.airline ?? "", result: done.status });
      if (done.status === "choose") {
        // No time given (or none at the time asked): the group picks from that day's flights.
        this.timeChoices.set(req.chatId, { req, login, times: done.times, at: Date.now() });
        await this.io.sendText(
          req.chatId,
          [`Available flights, ${done.route}, ${shortDate(done.date)}:`, ...done.times.map((t, i) => `${i + 1}. ${t}`), "", say("desk.r_times_footer")].join("\n")
        );
        return;
      }
      if (done.status === "noseat") {
        // The ticket's cabin is full on that flight: the group is told (TDIS, 2026-12-23).
        const flight = `${newFlightLine(done.flight)}${done.seats > 1 ? ` for ${done.seats} passengers` : ""}`;
        await this.io.sendText(req.chatId, say(done.cabin === "BUSINESS" ? "desk.r_no_business" : "desk.r_no_economy", { flight }));
        return;
      }
      if (done.status === "free") {
        // Nothing to pay: nothing is changed until the control room says Y (TDIS safety net).
        const airline = AIRLINE_NAMES[req.details!.airline ?? ""] ?? req.details!.airline;
        this.freeChanges = this.freeChanges.filter((f) => f.req.pnr !== req.pnr);
        this.freeChanges.push({ req, login, at: Date.now() });
        await this.toControlRoom(say("desk.free_change", { airline, group: req.group, flight: newFlightLine(done.newFlight) }));
        return;
      }
      if (done.status === "mail") {
        // No tick box on Change Flight: a no-show or flown ticket. Staff email the airline.
        const airline = AIRLINE_NAMES[req.details!.airline ?? ""] ?? req.details!.airline;
        // The mail as staff write it (TDIS format), ready to copy.
        const c = req.change;
        await this.toControlRoom(say("desk.mail_heading", { airline, group: req.group }));
        await this.toControlRoom(
          rescheduleMail({
            pnr: req.pnr!,
            surnames: c?.surnames?.length ? c.surnames : done.lastNames?.length ? done.lastNames : done.lastName ? [done.lastName] : [],
            route: (c?.newRoute ? c.route : null) ?? done.route ?? c?.route ?? null,
            date: c?.date ?? null,
            time: c?.time ?? done.time,
          })
        );
        // The airline's address on its own, so staff copy it straight into the mail.
        const email = RESCHEDULE_EMAILS[req.details!.airline ?? ""];
        await this.toControlRoom(email ?? `(${airline}'s reschedule email isn't saved yet)`);
        await this.io.sendText(req.chatId, say("desk.mail_sending"));
        return;
      }
      // A change with a price: the amount to pay with the picture, for the group to advise (TDIS, 2026-12-22).
      const caption = done.status === "quote" ? [...(done.amount > 0 ? [`Amount payable: ₦${done.amount.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`] : []), say("desk.quote_caption")].join("\n") : say("desk.rescheduled");
      if (done.screenshot) await this.io.sendImage(req.chatId, done.screenshot, caption);
      else await this.io.sendText(req.chatId, caption);
    } catch (err) {
      if (isCheckedIn(errorText(err))) {
        // The passenger has checked in: the group has the ticket offloaded, then sends R again (TDIS, 2026-12-23).
        this.io.record?.({ kind: "reschedule", airline: req.details!.airline ?? "", result: "checkedin" });
        await this.io.sendText(req.chatId, say("desk.r_checked_in"));
        return;
      }
      this.io.record?.({ kind: "reschedule", airline: req.details!.airline ?? "", result: "failed" });
      await this.toControlRoom(say("desk.reschedule_failed", { pnr: req.pnr ?? "", group: req.group, login: login.name, error: errorText(err) }));
    }
  }

  private async runOpen(req: DeskRequest, login: DeskLogin): Promise<void> {
    try {
      const done = await this.api.openTicket({ userId: login.userId, pnr: req.pnr! });
      this.io.record?.({ kind: "open", airline: "VALUEJET", result: "done" });
      const caption = say("desk.opened");
      if (done.screenshot) await this.io.sendImage(req.chatId, done.screenshot, caption);
      else await this.io.sendText(req.chatId, caption);
    } catch (err) {
      this.io.record?.({ kind: "open", airline: "VALUEJET", result: "failed" });
      await this.toControlRoom(say("desk.open_failed", { pnr: req.pnr ?? "", group: req.group, login: login.name, error: errorText(err) }));
    }
  }

  /** The airline only sells it: the group sees the amount, the control room decides (TDIS, 2026-12-28). */
  private async askPayment(what: PayWhat, total: number, was?: number): Promise<void> {
    const { req, login } = what;
    if (req.order?.cancelled) return;
    const ask = this.payments.add(what, total);
    if (was == null) await this.tell(req, say("desk.instant_payment_amount", { amount: naira(total) }));
    await this.toControlRoom(
      [
        `💳 *${PAY_HEAD} ${ask.ref}*`,
        "",
        this.requestSummary(req),
        `Login: ${login.name}`,
        "",
        ...(was == null ? ["Only instant payment is available."] : [`The price changed from ${naira(was)} before paying, so nothing was bought.`]),
        `*Total: ${naira(total)}*`,
        "",
        "Reply *Y* to buy it now or *N* to cancel.",
      ].join("\n")
    );
  }

  /** Y, N or the 4-digit number, in the control room only. */
  private async answerPayment(msg: DeskMessage): Promise<boolean> {
    const got = this.payments.answer(msg.text, msg.quoted?.text ?? "", this.freeChanges.filter((f) => Date.now() - f.at < FREE_CHANGE_TTL_MS).length);
    if (!got) return false;
    if (got.kind === "gone") await this.toControlRoom("That payment request is no longer waiting. Nothing was bought. Please send the booking request again.");
    else if (got.kind === "not_saved") await this.toControlRoom(`${PAY_HEAD} ${got.ask.ref}: I couldn't record this approval, so nothing was bought. Please send the booking request again.`);
    else if (got.kind === "wrong_code") await this.toControlRoom("That number doesn't match. Nothing was bought.");
    else if (got.kind === "which") await this.toControlRoom(`Which one? Please reply (swipe) on the message you are answering:\n${got.asks.map((a) => `• ${PAY_HEAD} ${a.ref}, ${naira(a.total)}`).join("\n")}`);
    else {
      const { ask } = got;
      const { req, login } = ask.what;
      if (got.kind === "no") await this.toControlRoom(`${PAY_HEAD} ${ask.ref} cancelled. Nothing was bought.`);
      else if (got.kind === "code") {
        await this.toControlRoom(`${PAY_HEAD} ${ask.ref}\n\n${this.requestSummary(req)}\n\nKindly confirm by replying *${ask.code}* to buy it for *${naira(ask.total)}*.`);
      } else {
        console.log(`[booking-desk] #${req.id} payment ${ask.ref} (${ask.total}) confirmed by ${msg.senderId}`);
        await this.toControlRoom(`Confirmed${msg.senderName ? ` by ${msg.senderName}` : ""}. Buying the ticket now with ${login.name}'s login.`);
        void this.buy(ask.what, ask.total).catch(async (err) => {
          console.error(`[booking-desk] payment ${ask.ref} failed:`, err);
          await this.toControlRoom(payUnclear(req, login, errorText(err)));
        });
      }
    }
    return true;
  }

  private async buy(what: PayWhat, total: number): Promise<void> {
    const { login, left, split } = what;
    const req: DeskRequest = { ...what.req, pay: { total } };
    const busyKey = `${login.userId}:${req.details!.airline}`;
    this.busyLogins.set(busyKey, (this.busyLogins.get(busyKey) ?? 0) + 1);
    let outcome: BookOutcome;
    try {
      outcome = await this.bookGroup(req, login, req.details!.passengers, split);
    } finally {
      this.release(busyKey);
    }
    if (typeof outcome === "object" && outcome.kind === "pay") await this.askPayment(what, outcome.total, total);
    else if (outcome === "cancelled") await this.toControlRoom(`${req.group} cancelled it in time. Nothing was bought.`);
    else if (outcome === "done" && left.length > 0 && !req.order?.cancelled) {
      // The rest of a party split over two bookings: held, or asked about again.
      await this.bookAll({ ...what.req, details: { ...what.req.details!, passengers: left }, partly: true }, login);
    }
  }

  /** Buying didn't end well: only a purchase that surely wasn't made is called that. */
  private async payFailed(req: DeskRequest, login: DeskLogin, reason: string): Promise<BookOutcome> {
    const changed = /PAY_PRICE_CHANGED.*\[total=([\d.]+)\]/s.exec(reason);
    if (changed) return { kind: "pay", total: Number(changed[1]) };
    const no = /PAY_NOT_DONE:\s*([\s\S]*)/.exec(reason);
    await this.toControlRoom(no ? `❌ Nothing was bought.\n\n${this.requestSummary(req)}\nLogin: ${login.name}\n\n${payReason(no[1]!)}\n\nKindly book manually, or send the request again.` : payUnclear(req, login, reason, this.requestSummary(req)));
    return "failed";
  }

  /** One booking (one PNR) for these passengers. */
  private async bookGroup(
    req: DeskRequest,
    login: DeskLogin,
    passengers: DeskRequestDetails["passengers"],
    split = false
  ): Promise<BookOutcome> {
    const order = req.order;
    if (order?.cancelled) return "cancelled";
    const airline = AIRLINE_NAMES[req.details!.airline!] ?? req.details!.airline;
    let started: { jobId: string; status: string; error?: string; refused?: boolean; lowBalance?: number };
    try {
      started = await this.api.book({
        request: { ...req.details!, passengers, ...(req.usf ? { airline: "UNITED_USF" } : {}) },
        departureTime: req.flight!.departureTime,
        returnTime: req.returnFlight?.departureTime,
        userId: login.userId,
        sessionKey: `whatsapp:${req.chatId}`,
        createdBy: `booking-desk:${login.name}`,
        groupName: req.chatId.endsWith("@g.us") ? req.group : undefined,
        ...(req.rebook ? { rebook: { pnr: req.rebook.pnr, samePnr: req.rebook.samePnr, ...(req.rebook.byHand ? { byHand: true } : {}), ...(req.partly ? { more: true } : {}) } } : {}),
        ...(req.pay ? { payNow: req.pay } : {}),
      });
    } catch (err) {
      started = { jobId: "", status: "FAILED", error: errorText(err) };
    }
    if (started.status === "FAILED" || !started.jobId) {
      if (req.pay) {
        if (started.lowBalance != null) {
          await this.toControlRoom(`❌ Nothing was bought: the last ${airline} balance read is ${naira(started.lowBalance)}, less than ${naira(req.pay.total)}.\n\nIf it has been funded, send "bal update", then send the booking request again.`);
          return "failed";
        }
        return this.payFailed(req, login, started.refused ? `PAY_NOT_DONE: ${started.error ?? "it couldn't be started"}` : (started.error ?? "no answer from the site"));
      }
      if (order?.cancelled) return "cancelled";
      this.rememberFailure(req, login);
      await this.toControlRoom(say("desk.booking_not_started", { airline, group: req.group, error: started.error ?? "unknown error" }));
      return "failed";
    }
    const jobId = started.jobId;
    order?.jobs.add(jobId);
    try {
      if (order?.cancelled) await this.stopJob(order, jobId); // C came while it was being started
      return await this.followJob(req, login, passengers, split, jobId);
    } finally {
      order?.jobs.delete(jobId);
    }
  }

  /** Waits for the booking and sends its itinerary, or says what went wrong. */
  private async followJob(
    req: DeskRequest,
    login: DeskLogin,
    passengers: DeskRequestDetails["passengers"],
    split: boolean,
    jobId: string
  ): Promise<BookOutcome> {
    const airline = AIRLINE_NAMES[req.details!.airline!] ?? req.details!.airline;
    const order = req.order;
    const startedAt = Date.now();
    const overland = req.details!.airline === "OVERLAND";
    let checkTold = 0; // when the control room last heard of Overland's security check
    let checkSince = "";
    let check: NonNullable<DeskJob["securityCheck"]> | null = null; // the one open now
    while (Date.now() - startedAt < (overland ? OVERLAND_POLL_LIMIT_MS : POLL_LIMIT_MS)) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (order?.stopped.has(jobId)) {
        if (check) await this.toControlRoom(`The Overland booking for ${req.group} was cancelled by the group. Its security check is no longer needed.`).catch(() => {});
        return "cancelled";
      }
      let job: DeskJob;
      try {
        job = await this.api.job(jobId);
      } catch {
        continue;
      }
      if (check && !job.securityCheck && job.status !== "FAILED" && job.status !== "CANCELLED") {
        const by = check.handler ? ` (${check.handler})` : "";
        await this.toControlRoom(`✅ Human check completed${by}. The Overland booking for ${req.group} is continuing.`).catch(() => {});
      }
      check = job.securityCheck ?? null;
      if (job.securityCheck) {
        const again = checkSince === job.securityCheck.since;
        if (!again || (checkTold && Date.now() - checkTold > CHECK_REMINDER_MS)) {
          checkSince = job.securityCheck.since;
          checkTold = again ? 0 : Date.now(); // one reminder, then the helper closes it at 20 minutes
          await this.toControlRoom(
            `${again ? "⏰ Still waiting" : "🧑‍💻 Waiting"} for human check: Overland booking for ${req.group}\n\n${this.requestSummary(req)}\n\n${
              job.securityCheck.handler
                ? `${job.securityCheck.handler} has it. Please complete the security check in the Edge window on ${job.securityCheck.worker ?? "the Overland booking computer"}.`
                : `It is in the Edge window on ${job.securityCheck.worker ?? "the Overland booking computer"}. One person only: send "take ${job.securityCheck.code}" before starting.`
            } The booking continues by itself after that.`
          ).catch((err) => console.error("[booking-desk] security check notice failed:", err));
        }
        continue;
      }
      if (job.status === "SUCCESS" && job.result) {
        if (order) order.booked = true;
        if (req.pay) {
          await this.sendBought(req, login, jobId, job.result);
          return "done";
        }
        // Screenshot caption: the price alone ("153,000"), then the
        // reminder in bold. The PNR follows alone in its own message, easy to
        // copy (TDIS, 2026-12-19).
        const lines: string[] = [];
        // USF: no price for the group; the control room compares it with the normal fare.
        if (job.result.totalPayable != null && !req.usf && !overland) {
          const amount = job.result.totalPayable.toLocaleString("en-US", { maximumFractionDigits: 2 });
          // A rebook at another price, higher or lower, says so (TDIS, 2026-12-26).
          const old = req.rebook?.oldTotal;
          const changed = !split && old != null && Math.abs(old - job.result.totalPayable) >= 1;
          lines.push(changed ? `*New fare: ${amount}*` : amount);
        }
        if (req.usf) {
          const seats = passengers.filter((p) => p.type !== "INFANT").length;
          await this.toControlRoom(
            say("desk.usf_booked", {
              group: req.group,
              normal: req.flight?.price ? `${req.flight.price} per adult` : "(no normal fare found)",
              usf: job.result.totalPayable != null ? `₦${job.result.totalPayable.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "(no amount shown)",
              pax: `${seats} passenger${seats === 1 ? "" : "s"}`,
              pnr: job.result.pnr ?? "",
            })
          );
        }
        if (req.watch) lines.unshift(say("desk.mb_booked", { flight: watchLine(req.watch, req.flight?.label) }));
        // A split booking: how many passengers this hold has (infants ride on an adult's seat).
        if (split) {
          const pax = passengers.filter((p) => p.type !== "INFANT").length;
          lines.push(`${pax} pax booked`);
        }
        lines.push(overland ? overlandCaption(job.result.totalPayable) : "*Kindly confirm the itinerary before advising issuance*");
        if (job.result.timeLimit) lines.push(`*${TIME_LIMIT}: ${job.result.timeLimit}*`);
        if (req.details?.airline === "VALUEJET") lines.push(`*${VALUEJET_NOTE}*`);
        const caption = lines.join("\n");
        let sent = false;
        // Two pictures go together, the caption under them (TDIS, 2026-12-24);
        // if that can't be done, one after the other as before.
        let together = false;
        if (this.io.sendImages && job.result.hasScreenshot && job.result.screenshotUrl && job.result.screenshot2Url) {
          try {
            const pictures = await Promise.all([this.api.screenshot(job.result.screenshotUrl), this.api.screenshot(job.result.screenshot2Url)]);
            await this.io.sendImages(req.chatId, pictures, caption);
            sent = together = true;
          } catch (err) {
            console.error(`[booking-desk] pictures couldn't go together for job ${jobId}:`, err);
          }
        }
        if (!sent && job.result.hasScreenshot && job.result.screenshotUrl) {
          try {
            await this.io.sendImage(req.chatId, await this.api.screenshot(job.result.screenshotUrl), caption);
            sent = true;
          } catch (err) {
            console.error(`[booking-desk] screenshot send failed for job ${jobId}:`, err);
          }
        }
        if (!sent) await this.io.sendText(req.chatId, caption);
        if (job.result.screenshot2Url && !together) {
          try {
            await this.io.sendImage(req.chatId, await this.api.screenshot(job.result.screenshot2Url), "");
          } catch (err) {
            console.error(`[booking-desk] second picture failed for job ${jobId}:`, err);
          }
        }
        if (job.result.pnr) {
          try {
            await this.io.sendText(req.chatId, job.result.pnr);
          } catch (err) {
            // The booking is made and shown already: never treated as a failed booking.
            console.error(`[booking-desk] PNR message failed for job ${jobId}:`, err);
          }
        }
        // No success note in the control room: the customer group gets the screenshot.
        return "done";
      }
      if (job.status === "FAILED" || job.status === "CANCELLED") {
        const reason = job.error?.detail || job.error?.message || job.status.toLowerCase();
        if (req.pay && !(job.status === "CANCELLED" && order?.stopped.has(jobId))) return this.payFailed(req, login, reason);
        if (order?.cancelled) {
          // Too late to stop, and it didn't go through either: nothing to the
          // group. Unless the seat was gone, the hold may exist: staff look.
          if (job.status === "FAILED" && !/SEAT_GONE|INSTANT_PAYMENT_ONLY|OVERLAND_(?:CHOOSE|NONE)/.test(reason) && !readSeatsShort(reason)) {
            await this.toControlRoom(`⚠️ ${req.group} cancelled this ${airline} booking while the airline may have been saving it. Please check ${login.name}'s ${airline} portal for a booking that isn't needed.\n\n${this.requestSummary(req)}\n\nIt ended with: ${reason}`);
          }
          return "cancelled";
        }
        const stop = req.rebook ? readRebookStop(reason) : null;
        if (stop) {
          await this.tell(req, stop.why === "on_hold" ? stillValid(stop.until) : say("desk.rebook_cant", { pnr: req.rebook!.pnr, reason: REBOOK_NO.issued }));
          return "failed";
        }
        if (overland && (await this.overlandAnswer(req, reason))) return "failed";
        const short = readSeatsShort(`${job.error?.message ?? ""} ${job.error?.detail ?? ""}`);
        if (short && job.status === "FAILED") return short;
        // The airline won't hold this flight (too close to departure): the
        // group is told, and the control room books it by hand.
        if (req.watch && /SEAT_GONE/.test(`${job.error?.message ?? ""} ${job.error?.detail ?? ""}`)) return "gone";
        // The seat went while saving (one-way): the group is told it's sold
        // out and shown what's still available; their pick is booked.
        if (/SEAT_GONE/.test(`${job.error?.message ?? ""} ${job.error?.detail ?? ""}`) && req.flight && !req.returnFlight && !req.details?.legs && req.kind === "book") {
          await this.seatGone(req);
          return "failed";
        }
        if (isInstantPaymentOnly(`${job.error?.message ?? ""} ${job.error?.detail ?? ""}`)) {
          const total = instantPaymentTotal(reason);
          if (total && !req.usf && PAY_BY_BOT.has(req.details!.airline!)) return { kind: "pay", total };
          await this.tell(req, say("desk.instant_payment"));
          await this.toControlRoom(say("desk.instant_payment_room", { summary: this.requestSummary(req), login: login.name }));
          return "failed";
        }
        this.rememberFailure(req, login);
        await this.toControlRoom(
          /could not be removed/i.test(reason)
            ? say("desk.insurance_stuck", { airline, group: req.group, login: login.name })
            : say("desk.booking_failed", { airline, group: req.group, login: login.name, reason })
        );
        return "failed";
      }
    }
    if (req.pay) return this.payFailed(req, login, "it is taking too long");
    this.rememberFailure(req, login);
    await this.toControlRoom(say("desk.booking_slow", { airline, group: req.group, job: jobId }));
    return "failed";
  }

  /** The bought ticket: its picture alone, the amount in its Payment Summary (TDIS, 2026-12-28). */
  private async sendBought(req: DeskRequest, login: DeskLogin, jobId: string, result: NonNullable<DeskJob["result"]>): Promise<void> {
    let sent = false;
    for (let i = 0; i < 2 && !sent && result.hasScreenshot && result.screenshotUrl; i++) {
      try {
        await this.io.sendImage(req.chatId, await this.api.screenshot(result.screenshotUrl), "");
        sent = true;
      } catch (err) {
        console.error(`[booking-desk] ticket picture failed for job ${jobId}:`, err);
      }
    }
    const amount = result.totalPayable != null ? naira(result.totalPayable) : "";
    await this.toControlRoom(`✅ Ticket bought for ${req.group}: ${[result.pnr, amount].filter(Boolean).join(", ")} (${login.name}'s login).${sent ? "" : "\n\n⚠️ Its picture couldn't be sent to the group. Please send the ticket by hand."}`);
    await this.api.paid?.(jobId).catch((err) => console.error(`[booking-desk] bought ticket ${jobId} not recorded as issued:`, err));
  }

  /** "MB list", "MB stop", "MB ..." and "MB" replying to a request. */
  private async handleMonitor(msg: DeskMessage): Promise<boolean> {
    const watcher = this.watcher!;
    const command = monitorCommand(msg.text);
    if (command) {
      // The control room sees every group's; a group sees its own.
      const inRoom = msg.chatId === this.controlRoom.get();
      const list = watcher.list(inRoom ? null : msg.chatId);
      const lines = list.map((w, i) => `${i + 1}. ${watchLine(w)} · ${w.details.passengers.map((p) => `${p.firstName} ${p.lastName}`).join(", ")}${inRoom ? ` (${w.group})` : ""}`).join("\n");
      if (list.length === 0) {
        await this.io.sendText(msg.chatId, say("desk.mb_none"));
        return true;
      }
      const which = command.kind === "stop" ? (command.which ?? (list.length === 1 ? 1 : null)) : null;
      const stop = which === "all" ? list : which ? list.slice(which - 1, which) : [];
      if (stop.length === 0) {
        await this.io.sendText(msg.chatId, say("desk.mb_list", { list: lines }));
        return true;
      }
      const out: string[] = [];
      for (const w of stop) {
        if (w.attempting) {
          out.push(say("desk.mb_booking_now", { flight: watchLine(w) }));
          continue;
        }
        watcher.remove(w.id);
        console.log(`[seat-watch] #${w.id} stopped from ${msg.chatId}`);
        out.push(say("desk.mb_stopped", { flight: watchLine(w) }));
      }
      await this.io.sendText(msg.chatId, out.join("\n"));
      return true;
    }
    const bare = isBareMonitorTrigger(msg.text);
    if (!bare && !isMonitorTrigger(msg.text)) return false;
    if (bare && !msg.quoted) return false;
    const asB = { ...msg, text: monitorToBooking(msg.text) };
    // Seats are watched on United's normal fares, which say nothing about USF seats.
    if (isUsfBooking(asB.text) || (msg.quoted && isUsfBooking(monitorToBooking(msg.quoted.text)))) {
      await this.io.sendText(msg.chatId, say("desk.mb_no_usf"));
      return true;
    }
    if (msg.quoted && (await this.startFromReply(asB, true))) return true;
    if (bare) return false;
    await this.start(asB, undefined, true);
    return true;
  }

  /** What an MB does with the first search. True when it's dealt with here. */
  private async readMonitor(req: DeskRequest, result: Exclude<ReadResult, { status: "missing" | "split" }>): Promise<boolean> {
    const d = result.request;
    if (result.status === "error" || result.status === "ready") return false; // ready: proceed() looks at the seats
    // Both ways are watched together, so each needs its time.
    if (d.returnDate && (!d.time || !d.returnTime)) {
      req.stage = "details";
      req.missing = ["flight time for each way"];
      await this.io.sendText(req.chatId, say("desk.missing", { items: "• flight time for each way" }));
      return true;
    }
    const flights = result.status === "choose" ? result.flights : [];
    // No time asked and flights with seats: the group picks one, as for a B.
    if (!d.time && flights.some((f) => !isFull(f))) return false;
    const back = result.leg === "return";
    const sold = result.status === "choose" ? from12h(result.soldOut) : null;
    const out = back && result.status === "choose" ? (result.flight?.departureTime ?? null) : back ? null : sold;
    req.exact = { out, back: back ? sold : null };
    req.openNow = flights.filter(hasSeat).map((f) => `${f.label} – ${f.price}`);
    await this.askControlRoom(req);
    return true;
  }

  /** The login is known: the flight is watched from now on. */
  private async beginWatch(req: DeskRequest, login: DeskLogin): Promise<void> {
    const watcher = this.watcher!;
    const d = req.details!;
    const exact = { exact: req.exact?.out ?? null, exactReturn: req.exact?.back ?? null };
    const line = watchLine({ details: d, ...exact });
    if (watcher.same(req.chatId, d)) {
      await this.io.sendText(req.chatId, say("desk.mb_already", { flight: line }));
    } else if (watcher.isFullUp()) {
      await this.io.sendText(req.chatId, say("desk.mb_full", { max: MAX_WATCHES }));
    } else {
      const w = watcher.add({ chatId: req.chatId, group: req.group, details: d, ...exact, login });
      console.log(`[seat-watch] #${w.id} ${req.group}: watching ${d.airline} ${line} (${login.name}'s login)`);
      await this.io.sendText(
        req.chatId,
        say("desk.mb_watching", { flight: line, names: d.passengers.map((p) => `${p.title ?? ""} ${p.firstName} ${p.lastName}`.trim()).join(", ") }) +
          (req.openNow?.length ? `\n\n${say("desk.mb_open_now", { flights: req.openNow.join("\n") })}` : "")
      );
    }
    this.finish(req);
  }

  /** A seat opened: booked on the shift's login, else on the one picked when the watch began. Nobody is asked, so the seat isn't lost. */
  private async bookWatch(w: Watch, seat: { flight: DeskFlight; returnFlight: DeskFlight | null }): Promise<void> {
    const req: DeskRequest = {
      id: this.nextId++,
      kind: "book",
      pnr: null,
      chatId: w.chatId,
      group: w.group,
      senderId: "",
      sourceMessageId: null,
      text: "",
      stage: "booking",
      details: w.details,
      flights: [],
      flight: seat.flight,
      returnFlight: seat.returnFlight,
      chooseLeg: "outbound",
      logins: [],
      reminders: 0,
      timer: null,
      watch: w,
    };
    try {
      req.logins = await this.api.logins(w.details.airline!);
    } catch (err) {
      // The website didn't answer: the next check tries again.
      console.warn(`[seat-watch] #${w.id}: logins failed:`, err);
      this.watcher!.again(w.id, w.details.passengers);
      return;
    }
    const held = isPrivate(req) ? null : this.heldLogin(req);
    const own = req.logins.find((l) => l.userId === w.login.userId);
    const login = held && !held.busy ? held.login : own && !this.isBusy(own, req) ? own : (held?.login ?? own ?? null);
    if (!login) {
      this.watcher!.remove(w.id);
      await this.toControlRoom(say("desk.mb_no_login", { group: w.group, flight: watchLine(w, seat.flight.label) }));
      return;
    }
    await this.runWith(req, login, false);
  }

  /** The seat went again, or there weren't enough: go on watching for the passengers left. */
  private async watchOn(req: DeskRequest, left: DeskRequestDetails["passengers"], why: "gone" | SeatsShort): Promise<void> {
    const w = req.watch!;
    const seats = why === "gone" ? 0 : why.count;
    const need = left.filter((p) => p.type !== "INFANT").length;
    const tell = seats > 0 && !w.toldShort;
    console.log(`[seat-watch] #${w.id}: ${why === "gone" ? "the seat went while booking" : `${seats} of ${need} seats`}, watching on`);
    this.watcher!.again(w.id, left, tell);
    if (tell) await this.io.sendText(req.chatId, say("desk.mb_short", { seats, needed: need, flight: watchLine(w, req.flight?.label) }));
  }

  private finish(req: DeskRequest): void {
    req.stage = "done";
    if (this.byChat.get(convOf(req)) === req) this.byChat.delete(convOf(req));
    // A login may have come free for a waiting request.
    if (this.poolQueue.length > 0) void this.drainPool().catch((err) => console.error("[login-pool] drain failed:", err));
  }

  private drop(req: DeskRequest): void {
    // A journey that can't be booked: the others aren't booked without it.
    if (req.joined && !req.joined.group.picks[req.joined.index] && !req.joined.group.failed) {
      req.joined.group.failed = true;
      const airline = AIRLINE_NAMES[req.details?.airline ?? ""] ?? req.details?.airline ?? "";
      const text = say("desk.multi_city_stopped", { airline });
      void (req.by ? this.tellPrivately(req, text) : this.io.sendText(req.chatId, text)).catch(() => {});
    }
    if (req.timer) clearTimeout(req.timer);
    req.timer = null;
    this.waitingForLogin = this.waitingForLogin.filter((r) => r !== req);
    this.poolQueue = this.poolQueue.filter((r) => r !== req);
    this.finish(req);
  }

  private async usfQuote(msg: DeskMessage): Promise<void> {
    const group = msg.isGroup ? await this.io.groupName(msg.chatId).catch(() => "a group") : "a private chat";
    const text = msg.text.replace(USF_QUOTE, "").trim();
    console.log(`[booking-desk] Q USF in ${group}: ${text}`);
    if (!this.api.usfQuote) return;
    try {
      const q = await this.api.usfQuote({ text, ...(msg.quoted?.text ? { quoted: msg.quoted.text } : {}) });
      // The prices: control room only, one block per leg.
      await this.toControlRoom(
        q.legs
          .map((leg) => [say("desk.usf_quote_head", { group, route: leg.route.replace("-", " → "), date: shortDate(leg.date) }), ...leg.lines].join("\n"))
          .join("\n\n")
      );
      // Sold out on USF (TDIS, 2026-12-17): the group is told there's no promo.
      const gone = q.legs.filter((leg) => leg.noPromo);
      if (gone.length > 0) {
        await this.io.sendText(
          msg.chatId,
          gone.length === q.legs.length
            ? say("desk.usf_no_promo")
            : say("desk.usf_no_promo_leg", { route: gone.map((leg) => `${leg.route.replace("-", " → ")} ${shortDate(leg.date)}`).join(", ") })
        );
      }
    } catch (err) {
      await this.toControlRoom(say("desk.usf_quote_failed", { group, text: text || msg.quoted?.text || "", error: errorText(err) }));
    }
  }

  /** A booking that failed, kept for "reset" (newest last). */
  private rememberFailure(req: DeskRequest, login?: DeskLogin): void {
    this.failures = this.failures.filter((f) => f.req.id !== req.id && Date.now() - f.at < RESET_WINDOW_MS);
    this.failures.push({ req, login, at: Date.now() });
    if (this.failures.length > 20) this.failures.shift();
  }

  private async reset(msg: DeskMessage): Promise<void> {
    // A failure is out of date once a newer request was sent in its group:
    // reset once brought back a morning request after a new B (TDIS, 2026-12-21).
    const fresh = this.failures.filter((f) => Date.now() - f.at < RESET_WINDOW_MS && (this.latestInChat.get(convOf(f.req)) ?? 0) <= f.req.id);
    // Replying to the failure message picks that one; otherwise the latest.
    const quoted = msg.quoted?.text ?? "";
    const pick = (quoted && [...fresh].reverse().find((f) => quoted.includes(f.req.group))) || fresh.at(-1);
    if (!pick) {
      await this.toControlRoom(say("desk.reset_nothing"));
      return;
    }
    this.failures = this.failures.filter((f) => f !== pick);
    const old = pick.req;
    if (!pick.login) {
      // Failed while being read: read again.
      const again: DeskRequest = { ...old, id: this.nextId++, timer: null, reminders: 0, followUp: undefined };
      this.byChat.set(convOf(again), again);
      console.log(`[booking-desk] reset: #${old.id} ${old.group} read again as #${again.id}`);
      await this.toControlRoom(say("desk.reset_reading", { group: again.group }));
      await this.read(again);
      return;
    }
    const login = pick.login;
    const airline = old.details?.airline ?? "";
    const loginAirline = old.usf ? "UNITED_USF" : airline;
    await this.api.forgetSessions?.({ userId: login.userId, airline: loginAirline }).catch((err) => console.warn("[booking-desk] forget sessions failed:", err));
    const req: DeskRequest = { ...old, id: this.nextId++, timer: null, reminders: 0, stage: "booking", watch: undefined };
    const current = this.byChat.get(convOf(req));
    if (!current || current.stage === "done") this.byChat.set(convOf(req), req);
    console.log(`[booking-desk] reset: #${old.id} ${old.group} again as #${req.id} with ${login.name}'s login`);
    await this.toControlRoom(say("desk.reset_again", { airline: AIRLINE_NAMES[airline] ?? airline, group: req.group, login: login.name }));
    await this.runWith(req, login, false);
  }

  private async toControlRoom(text: string): Promise<void> {
    const room = this.controlRoom.get();
    if (!room) {
      console.warn(`[booking-desk] no control room for: ${text}`);
      return;
    }
    await this.io.sendText(room, text).catch((err) => console.error("[booking-desk] control room send failed:", err));
  }
}

const CRANE_ALERT_EVERY_MS = 3 * 60_000;

interface PayWhat {
  req: DeskRequest;
  login: DeskLogin;
  left: DeskRequestDetails["passengers"]; // not in this booking
  split: boolean;
}

/** A payment request as it is saved: its order's sets as lists, and no timer. */
type SavedPay = Omit<PayAsk<unknown>, "what"> & { what: Omit<PayWhat, "req"> & { req: Omit<DeskRequest, "order" | "timer" | "joined" | "watch"> & { order?: { ids: string[]; by?: CopyBy; booked?: boolean } } } };
export interface PayStore {
  load(): SavedPay[];
  save(asks: SavedPay[]): void;
}

function packPays(asks: PayAsk<PayWhat>[]): SavedPay[] {
  return asks.map((a) => {
    const { order, timer: _timer, joined: _joined, watch: _watch, ...req } = a.what.req;
    return { ...a, what: { ...a.what, req: { ...req, ...(order ? { order: { ids: [...order.ids], by: order.by, booked: order.booked } } : {}) } } };
  });
}

function unpackPays(saved: SavedPay[]): PayAsk<PayWhat>[] {
  const orders = new Map<string, DeskOrder>(); // two payments of one request share its order
  return saved.map((a) => {
    const { order: kept, ...req } = a.what.req;
    const key = kept ? [...kept.ids].sort().join("|") : "";
    const order = kept && (orders.get(key) ?? { cancelled: false, by: kept.by, booked: kept.booked, ids: new Set(kept.ids), jobs: new Set<string>(), stopped: new Set<string>() });
    if (order && key) orders.set(key, order);
    return { ...a, what: { ...a.what, req: { ...req, timer: null, ...(order ? { order } : {}) } } };
  });
}

type BookOutcome = "done" | "failed" | "gone" | "cancelled" | SeatsShort | { kind: "pay"; total: number };

/** The airlines whose instant payment the bot makes (payNow.ts in the site). */
const PAY_BY_BOT = new Set(["UNITED", "ENUGU", "XEJET", "RANO"]);
const naira = (n: number) => `₦${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** What the airline asks for a flight it won't hold; null when the page didn't say. */
export function instantPaymentTotal(message: string): number | null {
  const m = /INSTANT_PAYMENT_ONLY[\s\S]*\[total=([\d.]+)\]/.exec(message);
  return m ? Number(m[1]) : null;
}

const payReason = (reason: string) => (/SEAT_GONE|SEATS_SHORT/.test(reason) ? "There are no longer enough seats on this flight." : reason.slice(0, 500));

function payUnclear(req: { group: string }, login: DeskLogin, reason: string, summary = ""): string {
  return `⚠️ *I can't tell whether this ticket was bought.* Please check ${login.name}'s portal BEFORE paying by hand. I won't try again.\n\n${summary || req.group}\n\n${reason.replace(/^PAY_UNCLEAR:\s*/, "").slice(0, 500)}`;
}

type SeatsShort = { kind: "split" | "cabin"; count: number; cabin: "ECONOMY" | "PREMIUM" | "BUSINESS" };

/** The "not enough seats" marker an airline booking fails with (see SeatsShortError.ts in the site). */
export function readSeatsShort(message: string): SeatsShort | null {
  const m = /SEATS_SHORT:(split|cabin):(\d+):(ECONOMY|PREMIUM|BUSINESS)/.exec(message);
  return m ? { kind: m[1] as SeatsShort["kind"], count: Number(m[2]), cabin: m[3] as SeatsShort["cabin"] } : null;
}

/** The marker a booking fails with when the airline only takes instant payment (see VarsBookOnHold.ts in the site). */
/** Overland's caption (TDIS, 2026-12-24): the fare plus the ₦1,000 it attracts. */
export function overlandCaption(total: number | null): string {
  const amount = total != null ? `${(total + OVERLAND_EXTRA).toLocaleString("en-US", { maximumFractionDigits: 2 })}, kindly` : "Kindly";
  return `${amount} note that Overland booking attracts 1k extra. Also confirm pax itinerary before advising issuance.`;
}

export function isInstantPaymentOnly(message: string): boolean {
  return /INSTANT_PAYMENT_ONLY/.test(message);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ─── control room group (saved next to the WhatsApp login) ───────────────

export interface ControlRoomStore {
  get(): string | null;
  set(chatId: string, senderIds: (string | null | undefined)[]): boolean;
}

export function fileControlRoomStore(adminNumber: () => string | null): ControlRoomStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "booking-control-room.txt");
  let cached: string | null | undefined;
  return {
    get() {
      if (cached === undefined) {
        cached = process.env.BOOKING_CONTROL_ROOM?.trim() || (existsSync(file) ? readFileSync(file, "utf8").trim() || null : null);
      }
      return cached;
    },
    set(chatId, senderIds) {
      const number = adminNumber();
      const numbers = senderIds.filter((id): id is string => !!id && /@s\.whatsapp\.net$/.test(id)).map((id) => id.split(/[:@]/)[0]);
      if (!number || !numbers.includes(number)) return false;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, chatId);
      cached = chatId;
      console.log(`[booking-desk] control room set to ${chatId}`);
      return true;
    },
  };
}

/** The logins picked for the shift, saved next to the WhatsApp login. */
export function filePickStore(): PickStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "booking-shift-logins.json");
  return {
    load() {
      try {
        if (existsSync(file)) {
          const s = JSON.parse(readFileSync(file, "utf8")) as Partial<SavedPicks>;
          return { shift: s.shift ?? [], airlines: s.airlines ?? {} };
        }
      } catch (err) {
        console.error("[booking-desk] couldn't read the saved logins:", err);
      }
      return { shift: [], airlines: {} };
    },
    save(picks) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(picks));
    },
  };
}

/** The payments waiting for the control room, saved next to the WhatsApp login. */
export function filePayStore(file = join(process.env.AUTH_DIR || "auth_info", "booking-payments.json")): PayStore {
  return {
    load: () => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SavedPay[]) : []),
    save(asks) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(asks));
      renameSync(`${file}.tmp`, file); // never half written
    },
  };
}

export const bookingDeskEnabled = () => (process.env.BOOKING_DESK ?? "").trim().toLowerCase() === "on";
