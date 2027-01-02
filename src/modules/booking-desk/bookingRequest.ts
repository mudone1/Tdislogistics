import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";
import { correctAirportsFromText } from "@/modules/travel-assistant/parser/airportCheck";
import { findAirlineNames } from "@/flights/lib/airlines";
import { withoutQuotedEconomy } from "./cabinSections";
import { parseFlightQuery } from "@/modules/travel-assistant/parser/parseFlightQuery";
import { tooFarAhead, travelDate } from "../travel-assistant/parser/travelDate";
import { todayForAi, weekdayDates, withoutPeople } from "../travel-assistant/parser/weekdayDate";
import { EMAIL_SEARCH_RE, findPhoneInText, normalizePhone } from "@/modules/travel-assistant/contactFields";
import { ageMarks, birthDateFor, nameWithoutKind, withoutAges } from "./childAge";
import { splitStuckTitles } from "./passengerCheck";
import { caseAsWritten, isCaps, mayBeName, splitPassengerName, surnameInCapitals, withoutHyphens } from "./passengerName";
import { DESK_AIRLINES, STAFF_LOGIN_AIRLINE_NAMES, toDeskAirline, type DeskAirline } from "@/modules/staff/airlineLogins";

// Reads a WhatsApp booking request ("B United Abuja to Lagos tomorrow 7am,
// Mr John Okafor, 0803..., john@x.com") into what a book-on-hold needs, and
// says what's missing.

export const BOOKING_TITLES = ["Mr", "Mrs", "Ms", "Miss", "Master", "Dr"] as const;

export interface BookingPassenger {
  title: string | null;
  firstName: string;
  lastName: string;
  // Children and infants only: worked out from the date of birth written after
  // the name, or from "child", "infant" or an age beside it (childAge.ts)
  // (age on the travel date: under 2 = infant, 2 to 11 = child).
  type?: "CHILD" | "INFANT";
  dateOfBirth?: string; // YYYY-MM-DD
  dateOfBirthIssue?: string; // a date of birth that can't be right (in the future)
  nin?: string; // Overland: the last 6 digits only (nin.ts)
}

export interface BookingRequest {
  airline: DeskAirline | null;
  airlineText: string | null; // what the customer wrote, when it isn't one we book
  origin: string | null;
  destination: string | null;
  date: string | null; // YYYY-MM-DD
  time: string | null; // "HH:MM" 24h, as asked
  returnDate: string | null; // YYYY-MM-DD, round trips only
  returnTime: string | null; // "HH:MM" 24h, as asked for the return
  cabin: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST"; // economy unless another cabin is asked
  // The return's own cabin, when the message gives it one that differs (TDIS,
  // 2026-12-17: "ABV-LOS business class, return 27 Dec economy"). Null: same.
  returnCabin?: "ECONOMY" | "PREMIUM" | "BUSINESS" | "FIRST" | null;
  passengers: BookingPassenger[];
  phone: string | null;
  email: string | null;
  // A multi-city booking held as one PNR (Enugu Air, TDIS 2026-12-21): every
  // journey with the flight picked. origin/destination/date are the first one's.
  legs?: { origin: string; destination: string; date: string; time: string | null }[];
  // "Future fare" (TDIS, 2026-12-22): travel 10 days from the booking day, only
  // class Y (economy) or J (business).
  futureFare?: boolean;
}

/** "Future Fare", "Future Full Fare", "future fare business", "Future Full Fare Economy"... */
export const FUTURE_FARE_RE = /\bfuture\s*(?:full\s*)?fare\b/i;

/** A day as YYYY-MM-DD, `days` after another. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Future Fare: the date (10 days after today), one way, economy or business by the words. */
export function applyFutureFare(r: BookingRequest, text: string, today = lagosToday()): BookingRequest {
  if (!FUTURE_FARE_RE.test(text) && !r.futureFare) return r;
  const business = /\b(business|premium|biz|j\s*class)\b/i.test(text) || (r.futureFare === true && r.cabin !== "ECONOMY");
  return { ...r, futureFare: true, date: addDays(today, 10), returnDate: null, returnTime: null, returnCabin: null, cabin: business ? "BUSINESS" : "ECONOMY" };
}

/** Future Fare's one class: Y for economy, J for business. */
export const futureFareClass = (r: Pick<BookingRequest, "futureFare" | "cabin">): "Y" | "J" | null => (r.futureFare ? (r.cabin === "ECONOMY" ? "Y" : "J") : null);

// ─── time ───────────────────────────────────────────────────────────────

/**
 * "7am", "7 a.m.", "07:30", "13:00", "13 hours", "13hrs", "1pm", "1:30 PM",
 * "13 o'clock", "730", "0730", "7 30" -> { hour, minute }. Bare "7" is read as given (07:00).
 */
export function parseClockTime(raw: string | null | undefined): { hour: number; minute: number } | null {
  if (!raw) return null;
  const s = raw.toLowerCase().replace(/\s+/g, " ").trim();
  // "730", "0730", "1930hrs": no mark between the hour and the minutes.
  const joined = /^(\d{1,2})(\d{2})(?!\d)/.exec(s);
  const m = /(\d{1,2})(?:(?:\s*[:.;,h]\s*|\s)(\d{2})(?!\d))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|hours?|hrs?|o'?clock)?/.exec(joined ? `${joined[1]}:${joined[2]}${s.slice(joined[0].length)}` : s);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const suffix = (m[3] ?? "").replace(/[.\s]/g, "");
  if (suffix.startsWith("p") && hour < 12) hour += 12;
  if (suffix.startsWith("a") && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function toHHMM(t: { hour: number; minute: number }): string {
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

export function to12h(hhmm: string): string {
  const t = parseClockTime(hhmm);
  if (!t) return hhmm;
  const h = t.hour % 12 === 0 ? 12 : t.hour % 12;
  return `${String(h).padStart(2, "0")}:${String(t.minute).padStart(2, "0")} ${t.hour < 12 ? "AM" : "PM"}`;
}

/**
 * The flight that matches the asked time: same clock hour counts ("1 PM"
 * matches 1:00–1:59 PM). When several share the hour, the closest wins.
 */
export function matchFlightTime<T extends { departureTime: string }>(asked: string, flights: T[]): T | null {
  const want = parseClockTime(asked);
  if (!want) return null;
  let best: { flight: T; gap: number } | null = null;
  for (const flight of flights) {
    const dep = parseClockTime(flight.departureTime);
    if (!dep || dep.hour !== want.hour) continue;
    const gap = Math.abs(dep.minute - want.minute);
    if (!best || gap < best.gap) best = { flight, gap };
  }
  return best?.flight ?? null;
}

// ─── reading the message ────────────────────────────────────────────────

function lagosToday(): string {
  return new Date(Date.now() + 60 * 60_000).toISOString().slice(0, 10);
}

function normalizeTitle(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim().replace(/\.$/, "").toLowerCase() : "";
  if (!s) return null;
  if (s === "mstr") return "Master";
  if (s === "doctor") return "Dr";
  return BOOKING_TITLES.find((t) => t.toLowerCase() === s) ?? null;
}

// No title written: a clearly male name is Mr and a clearly female name is
// Ms (every portal that asks for a title offers Ms; ValueJet asks for none).
// Unclear names stay without a title, and the customer is asked.
export function titleFromGender(gender: unknown): string | null {
  if (gender === "male") return "Mr";
  if (gender === "female") return "Ms";
  return null;
}

/**
 * The title written right before this passenger's name. The AI once left out
 * "Miss Angel Osumade"'s, and the group was asked for it (TDIS, 2026-12-24).
 */
export function titleBeforeName(p: Record<string, unknown>, text: string): string | null {
  const name = cleanName(p.fullName) || [cleanName(p.firstName), cleanName(p.lastName)].filter(Boolean).join(" ");
  const words = name.split(" ").filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return null;
  const m = new RegExp(`(?:^|[^\\p{L}])(mr|mrs|ms|miss|master|mstr|dr|doctor)[.*_:]*\\s+[*_]*${words.join("\\s+")}(?![\\p{L}])`, "iu").exec(text);
  return m ? normalizeTitle(m[1]) : null;
}

function cleanName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

const EXTRACT_PROMPT = `You read flight booking requests sent to a Nigerian travel agency on WhatsApp.
Return ONLY JSON:
{"airline": string|null, "origin": string|null, "destination": string|null, "date": "YYYY-MM-DD"|null,
 "time": string|null, "returnDate": "YYYY-MM-DD"|null, "returnTime": string|null,
 "cabin": "economy"|"premium"|"business"|"first"|null, "passengers": [{"title": string|null, "gender": "male"|"female"|null, "fullName": string, "femaleNames": [string], "dateOfBirth": "YYYY-MM-DD"|null}],
 "phone": string|null, "email": string|null}
Rules:
- airline: the airline named (e.g. "United", "Enugu Air", "Rano", "XeJet", "ValueJet", "Overland"). VK means ValueJet, UN means United,
  "Enugu" on its own (not a city in the route) means Enugu Air. Read a misspelt name as the airline it is closest to
  ("valujet", "vaue jet" -> "ValueJet"; "unitd" -> "United"; "xjet" -> "XeJet"; "ranno" -> "Rano").
- origin/destination: 3-letter IATA codes (Abuja=ABV, Lagos=LOS, Port Harcourt=PHC, Kano=KAN, Enugu=ENU, Owerri=QOW, Asaba=ABB, Benin=BNI, Calabar=CBQ, Uyo=QUO, Kaduna=KAD, Sokoto=SKO, Maiduguri=MIU, Yola=YOL, Jos=JOS, Ilorin=ILR, Akure=AKR, Gombe=GMO, Bauchi=BCU, Katsina=DKA, Gusau=QUS, Jalingo=JAL, Ogun/Gateway/Iperu=GWI, Minna=MXJ, Makurdi=MDI, Warri=QRW, Ibadan=IBA,
  Anambra=ANA, Ekiti=EKK, Yenagoa=BIA). CHE and ANA both mean Anambra: always answer ANA. Codes may be written on their own, origin first: "ANA ABV 03 JAN" is Anambra to Abuja.
- date: resolve words like "tomorrow" or "Friday" against today's date and the coming days, given below. "Friday" is the coming Friday. "Next tomorrow" is the day after tomorrow.
  A travel date is always ahead of today, and at most 12 months ahead. Written as staff do: "26DEC", "26/12", "26.12", "Dec 26", "26th of December", "Feb 3".
  A day without a month ("26th", "on the 3rd") is the coming one: this month, or next month when it has passed this month.
  A day and month without a year is the coming one: "3 Jan" sent in December is next January.
  A return day without a month is the first one after the outbound date.
- time: the departure time asked for, exactly as written ("7am", "13:00", "1 pm", "7.30", "730", "0730hrs", "7 30", "7"), or null.
  "7.30", "730", "7 30" after the date is a time, not a date, a price or a flight number.
- returnDate/returnTime: for a round trip ("to return", "return on", "coming back", a second line with the route reversed,
  e.g. "Bni-Los 18th Dec to return Los-Bni 21st Dec"), the return flight's date and time asked for; null for one-way.
- cabin: "first" when first class is asked, "business" when business class is asked, "premium" when premium (economy) is asked, "economy" when
  economy is asked; null when no cabin is mentioned.
- passengers: every traveller. The airline is never a passenger ("Arik" above "Miss Bolanle Ade" is the airline). title is Mr, Mrs, Ms, Miss, Master or Dr ONLY if written; otherwise null. Never guess a title.
  gender: from the given (first and middle) names only, not the surname. "male" when every given name is widely known as a
  male name (Nigerian — Yoruba, Igbo, Hausa — Muslim, Christian or English names, e.g. Muhammed, Chinedu, Tunde, John);
  "female" when a given name is widely known as a female name (e.g. Aisha, Ngozi, Funke, Mary); null when a name is
  unisex or you aren't sure (e.g. Tobi, Ayo, Chidi, Kelechi, Sam). Fill it whether or not a title is written.
  fullName: EVERY name of the passenger, in the order written, each word spelled and capitalised EXACTLY as
  written (keep a word in CAPITALS in capitals, keep a comma as in "OKAFOR, John"). Never drop, merge or reorder a
  name — three names stay three, four stay four. Leave the title (Mr/Mrs/Ms/Miss/Master/Dr) out; keep honorifics such
  as Chief, Alhaji, Honourable, Professor in it ("Chief Emeka Obi" -> "Chief Emeka Obi"). Leave out "child", "infant" and an
  age written beside the name ("Child Amina Bello 10years" -> "Amina Bello").
  femaleNames: the words of fullName that are widely known as female given names (e.g. "Esther", "Ngozi", "Aisha",
  "Ogechi"); [] when none.
  dateOfBirth: a date written after a passenger's name, or marked DOB / date of birth for them, at any age (e.g. "Amina Bello 12/03/2024", "John Okafor DOB 4 May 1985"), or null.
  Dates are day first: 12/03/2024 and 12-03-24 mean 12 March 2024. Never use the travel date as a date of birth, and never work one out from an age: "10 years" is null.
- phone/email: the contact details, as written, or null.
Never invent anything that isn't in the message.`;

export async function readBookingRequest(written: string): Promise<BookingRequest> {
  const text = splitStuckTitles(written);
  const today = lagosToday();
  let ai: Record<string, unknown> = {};
  let aiAnswered = false;
  try {
    const raw = await jsonCompletion([
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: `Today is ${todayForAi(today)}.\n\nMessage:\n${text}` },
    ]);
    ai = JSON.parse(raw) as Record<string, unknown>;
    aiAnswered = true;
  } catch (err) {
    console.warn("[booking-desk] AI read failed, using the plain parser only:", err);
  }

  const undated = withoutAges(text); // "10 years" is no day of the month
  const plain = parseFlightQuery(undated);
  const airlineText = typeof ai.airline === "string" && ai.airline.trim() ? ai.airline.trim() : null;
  const airline = toDeskAirline(airlineText) ?? airlineFromText(airlineText ?? "") ?? airlineFromText(text);
  const aiPassengers = withMissedFromList(withoutAirlineNames(Array.isArray(ai.passengers) && ai.passengers.length > 0 ? ai.passengers : titledLines(text), text), text);
  if (!(Array.isArray(ai.passengers) && ai.passengers.length > 0) && aiPassengers.length > 0) console.warn(`[booking-desk] AI gave no passengers; read ${aiPassengers.length} from titled lines`);
  const passengers = aiPassengers
    .map((p) => (typeof p.fullName === "string" ? { ...p, fullName: nameWithoutKind(cleanName(p.fullName)) } : p) as Record<string, unknown>)
    .map((p) => ({
      ...honorificIntoName({ title: titleBeforeName(p, text) ?? normalizeTitle(p.title) ?? titleFromGender(p.gender), rawTitle: p.title, ...nameBoxes(p, airline, text) }),
      gender: p.gender,
      written: cleanName(p.fullName) || [cleanName(p.firstName), cleanName(p.lastName)].filter(Boolean).join(" "),
      dob: typeof p.dateOfBirth === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dateOfBirth) ? p.dateOfBirth : null,
    }))
    .filter((p) => p.firstName || p.lastName);
  const code = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null);
  const names = passengers.map((p) => p.written);
  // "Mr Elijah Friday" with no date written: the date is asked for.
  const plainDates = parseFlightQuery(withoutPeople(undated, names));
  const readDate = travelDate(typeof ai.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ai.date) ? ai.date : plainDates.date, undated, today);
  const timeParsed = parseClockTime(typeof ai.time === "string" ? ai.time : aiAnswered ? null : onlyTime(text));
  const readReturn = travelDate(
    typeof ai.returnDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ai.returnDate) ? ai.returnDate : plainDates.isRoundTrip ? plainDates.returnDate : null,
    undated,
    today,
    readDate ?? today
  );
  const { date, returnDate } = weekdayDates({ date: readDate, returnDate: readReturn }, undated, names, today);
  const returnTimeParsed = returnDate ? parseClockTime(typeof ai.returnTime === "string" ? ai.returnTime : null) : null;
  const phoneRaw = typeof ai.phone === "string" && ai.phone.trim() ? ai.phone : findPhoneInText(text);
  const emailRaw = typeof ai.email === "string" && EMAIL_SEARCH_RE.test(ai.email) ? ai.email : (EMAIL_SEARCH_RE.exec(text)?.[0] ?? null);

  // The airport actually named wins over the AI's (Asaba read as Abuja).
  const airports = { origin: code(ai.origin) ?? plain.origin, destination: code(ai.destination) ?? plain.destination };
  correctAirportsFromText(airports, text);
  // The same airport both ways is a misreading: the origin is asked for, never searched.
  if (airports.origin && airports.origin === airports.destination) {
    console.warn(`[booking-desk] read ${airports.origin} to ${airports.destination}; the origin is asked for`);
    airports.origin = null;
  }
  const { origin, destination } = airports;
  // "Enugu" alone, when the route doesn't go to or from Enugu: Enugu Air.
  const enuguAir = !airline && /\benugu\b/i.test(text) && origin !== "ENU" && destination !== "ENU" ? ("ENUGU" as const) : null;
  // "child", "infant" or an age beside the name, where no date of birth fits it.
  const marks = ageMarks(text, passengers.map((p) => ({ name: p.written, title: p.title })));
  passengers.forEach((p, i) => {
    const mark = marks[i];
    if (!mark) return;
    if (p.dob && (mark.months === null || Math.abs(ageOn(p.dob, today) - Math.floor(mark.months / 12)) <= 1)) return;
    p.dob = birthDateFor(mark, p.written, today);
  });
  return applyFutureFare({
    airline: airline ?? enuguAir,
    airlineText: airline ?? enuguAir ? null : airlineText,
    origin,
    destination,
    date,
    time: timeParsed ? toHHMM(timeParsed) : null,
    returnDate,
    returnTime: returnTimeParsed ? toHHMM(returnTimeParsed) : null,
    ...legCabins(cabinFrom(ai.cabin, text), text, returnDate),
    passengers: adultsFirst(sharedSurname(passengers.map((p) => fixRepeatedSurname(p))).map(({ gender, dob, written: _written, ...p }) => withAge({ ...p, firstName: withoutHyphens(p.firstName), lastName: withoutHyphens(p.lastName) }, gender, dob, date ?? today))),
    phone: phoneRaw ? (normalizePhone(phoneRaw) ?? phoneRaw.trim()) : null,
    email: emailRaw ? cleanEmail(emailRaw) : null,
  }, text, today);
}

/**
 * The first-name and last-name boxes for one passenger, by the TDIS rules in
 * passengerName.ts (the airline decides the order). Falls back to the AI's
 * own firstName/lastName when it gave no fullName.
 */
function nameBoxes(p: Record<string, unknown>, airline: DeskAirline | null, text: string): { firstName: string; lastName: string } {
  let full = cleanName(p.fullName) || [cleanName(p.firstName), cleanName(p.lastName)].filter(Boolean).join(" ");
  // "IGWE Peter Musa" read as title "IGWE", name "Peter Musa": it is part of the name.
  const title = cleanName(p.title);
  if (mayBeName(title) && !full.toLowerCase().split(/[^a-z]+/).includes(title.toLowerCase())) full = `${title} ${full}`;
  const femaleNames = Array.isArray(p.femaleNames) ? p.femaleNames.filter((w): w is string => typeof w === "string") : [];
  return splitPassengerName({ fullName: caseAsWritten(full, text), airline, title: typeof p.title === "string" ? p.title : null, gender: p.gender, femaleNames });
}

/** A name that is only an airline's ("Arik", "Air Peace", "United Nigeria"). */
const AIRLINE_ONLY = /^(?:arik(?:\s*air)?|air\s*-?peace|aero(?:\s*contractors?)?|ibom(?:\s*-?air)?|united(?:\s*nigeria)?(?:\s*air(?:lines?)?)?|enugu\s*air|rano(?:\s*air)?|xe\s*-?jet|value\s*-?jet|overland(?:\s*airways?)?|usf)$/i;

/**
 * The AI once listed the airline as a passenger ("B Arik / Miss Bolanle
 * OLUKANNI" asked for Arik's full name, TDIS 2026-12-23). Such a name is left
 * out, unless a title is written right before it ("Mr Arik"), and any titled
 * passenger line the AI missed because of it is put back.
 */
export function withoutAirlineNames(passengers: unknown[], text: string): Record<string, unknown>[] {
  const nameOf = (p: Record<string, unknown>) => cleanName(p.fullName) || [cleanName(p.firstName), cleanName(p.lastName)].filter(Boolean).join(" ");
  const all = passengers.filter((p): p is Record<string, unknown> => !!p && typeof p === "object");
  const kept = all.filter((p) => {
    const name = nameOf(p);
    return !AIRLINE_ONLY.test(name) || new RegExp(`\\b(?:mr|mrs|ms|miss|master|mstr|dr|doctor)\\.?\\s+${name}\\b`, "i").test(text);
  });
  if (kept.length === all.length) return all;
  console.warn("[booking-desk] the airline was read as a passenger; left out");
  const wordsOf = (p: Record<string, unknown>) => nameOf(p).toLowerCase().split(/[^a-z'-]+/).filter(Boolean);
  const missed = titledLines(text).filter((t) => !kept.some((k) => { const have = new Set(wordsOf(k)); return wordsOf(t).some((w) => have.has(w)); }));
  return [...kept, ...missed];
}

const LIST_MARK = /^\s*(?:\d{1,2}\s*[.):-]*|[•*-]+)\s*(?=\p{L})/u;

/**
 * The AI once read three of four numbered passengers (TDIS, 2026-12-30). A
 * numbered line with a title is a passenger, so one left out is put back, but
 * only when everyone the AI did read is, word for word, on a line of their own.
 */
export function withMissedFromList(passengers: Record<string, unknown>[], text: string): Record<string, unknown>[] {
  const wordsIn = (p: Record<string, unknown>) =>
    nameWithoutKind(cleanName(p.fullName) || [cleanName(p.firstName), cleanName(p.lastName)].filter(Boolean).join(" ")).toLowerCase().split(/[^\p{L}'-]+/u).filter(Boolean).sort().join(" ");
  const listed = titledLines(text.split(/\r?\n/).filter((l) => /^\s*\d{1,2}\s*[.):-]/.test(l)).join("\n"));
  const left = listed.filter((p, i) => listed.findIndex((q) => wordsIn(q) === wordsIn(p)) === i);
  if (left.length <= passengers.length) return passengers;
  for (const p of passengers) {
    const at = left.findIndex((l) => wordsIn(l) === wordsIn(p));
    if (at < 0) return passengers;
    left.splice(at, 1);
  }
  console.warn(`[booking-desk] AI left out ${left.length} of the numbered passengers; put back`);
  return [...passengers, ...left];
}

const CLOCK_WRITTEN = /(?<![\d:.,/])(?:\d{1,2}[:.]\d{2}\s*[ap]\.?m\b|\d{1,2}:\d{2}(?![\d:])|\d{1,2}\s*[ap]\.?m\b)/gi;
/** The one clock time in the text, for when the AI didn't answer; null when there are none or several. */
export function onlyTime(text: string): string | null {
  const times = [...new Set([...text.matchAll(CLOCK_WRITTEN)].map((m) => parseClockTime(m[0])).filter((t) => t !== null).map(toHHMM))];
  return times.length === 1 ? times[0]! : null;
}

/**
 * Backup when the AI gives no passengers: each line that starts with a title
 * ("Mr. Nicholas Achikasim", "Miss Amina BELLO 12/03/2025") is a passenger.
 * A CAPS word is the surname, otherwise the last word; a date at the end is
 * the date of birth (day first).
 */
export function titledLines(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // "1. Mr John Okafor", "2) Mrs ...", "• Miss ...": the list's number isn't part of
    // the name (TDIS, 2026-12-30: six numbered passengers were asked for again).
    const line = raw.replace(LIST_MARK, "");
    // "Child: Miss Amina Bello", "Miss Amina Bello (10 years)": the name alone.
    const m = /^\s*(mr|mrs|ms|miss|master|mstr|dr|doctor)\.?\s+(.+?)\s*$/i.exec(withoutAges(line).replace(/^\s*(?:child|infant|baby)\b[\s:.-]*(?=(?:mr|mrs|ms|miss|master|mstr|dr)\b)/i, ""));
    if (!m) continue;
    let rest = nameWithoutKind(m[2].replace(/[\s.,;()-]+$/, ""));
    let dateOfBirth: string | null = null;
    const d = /\s+(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(rest);
    if (d) {
      const year = fullYear(d[3]);
      dateOfBirth = `${year}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
      rest = rest.slice(0, d.index);
    }
    const words = rest.split(/\s+/).filter((w) => /^[A-Za-z'-]+$/.test(w));
    if (words.length < 2) continue;
    const caps = words.find((w) => w.length > 1 && w === w.toUpperCase());
    const lastName = caps ?? words[words.length - 1];
    out.push({ title: m[1], gender: null, fullName: words.join(" "), firstName: words.filter((w) => w !== lastName).join(" "), lastName, dateOfBirth });
  }
  return out;
}

/** "85" → 1985, "24" → 2024: a birth year is never ahead of today. */
function fullYear(y: string): number {
  if (y.length !== 2) return Number(y);
  const n = 2000 + Number(y);
  return n > Number(lagosToday().slice(0, 4)) ? n - 100 : n;
}

const DOB_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * One passenger whose date of birth came on its own ("DOB 12/03/1985", or a
 * reply with just the date): it is theirs. A plain date counts only when it is
 * at least 12 years back, so a travel date is never taken for one.
 */
export function fillLoneBirthDate(r: BookingRequest, text: string, today = lagosToday()): BookingRequest {
  const p = r.passengers[0];
  if (r.airline !== "OVERLAND" || r.passengers.length !== 1 || !p || p.dateOfBirth || p.dateOfBirthIssue) return r;
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?[\s/.-]+(\d{1,2}|[a-z]{3,9})[\s,/.-]+(\d{4}|\d{2})\b/gi)) {
    const month = /^\d/.test(m[2]!) ? Number(m[2]) : DOB_MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
    const day = Number(m[1]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const labelled = /(?:d\.?o\.?b\.?|date of birth|birth ?date|born)[\s:.-]*(?:on\s*)?$/i.test(text.slice(0, m.index));
    if (m[3]!.length === 2 && !labelled) continue;
    const iso = `${fullYear(m[3]!)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso || iso > today || ageOn(iso, today) < 12) continue;
    return { ...r, passengers: [withAge(p, null, iso, r.date ?? today)] };
  }
  return r;
}

/** Age in whole years on a date (both YYYY-MM-DD). */
export function ageOn(dateOfBirth: string, onDate: string): number {
  const [by, bm, bd] = dateOfBirth.split("-").map(Number);
  const [y, m, d] = onDate.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/**
 * A date of birth after the name makes the passenger a child (2 to 11 on the
 * travel date) or an infant (under 2); 12 and over stays an adult. Children
 * and infants are Master (boys) or Miss (girls).
 */
export function withAge(p: BookingPassenger, gender: unknown, dateOfBirth: string | null, travelDate: string): BookingPassenger {
  if (!dateOfBirth) return p;
  if (dateOfBirth > travelDate) return { ...p, dateOfBirthIssue: `${dateOfBirth} is after the travel date` };
  const age = ageOn(dateOfBirth, travelDate);
  // Adults keep theirs: Overland asks for it (TDIS, 2026-12-24).
  if (age >= 12) return { ...p, dateOfBirth };
  const girl = gender === "female" || p.title === "Miss" || p.title === "Ms" || p.title === "Mrs";
  const boy = gender === "male" || p.title === "Master" || p.title === "Mr";
  return { ...p, type: age < 2 ? "INFANT" : "CHILD", dateOfBirth, title: girl ? "Miss" : boy ? "Master" : null };
}

/** The lead passenger must be an adult: adults first, then children, then infants (order kept within each). */
export function adultsFirst(passengers: BookingPassenger[]): BookingPassenger[] {
  const rank = (p: BookingPassenger) => (p.type === "INFANT" ? 2 : p.type === "CHILD" ? 1 : 0);
  return passengers.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map(({ p }) => p);
}

/**
 * An honorific the AI put in the title (Professor, Honourable, Chief…) is part
 * of the first name (TDIS rule), unless the first name already starts with it.
 */
export function honorificIntoName(p: { title: string | null; rawTitle: unknown; firstName: string; lastName: string }): BookingPassenger {
  const raw = typeof p.rawTitle === "string" ? p.rawTitle.trim() : "";
  const known = normalizeTitle(raw);
  const out = { title: p.title, firstName: p.firstName, lastName: p.lastName };
  const inSurname = p.lastName.toLowerCase().split(" ").includes(raw.toLowerCase());
  if (raw && !known && !inSurname && !p.firstName.toLowerCase().startsWith(raw.toLowerCase())) out.firstName = `${raw} ${p.firstName}`.trim();
  return out;
}

const CABIN_WORD = /\b(economy|premium|business|biz|first\s*class)\b/gi;
const cabinOfWord = (w: string): BookingRequest["cabin"] =>
  /first/i.test(w) ? "FIRST" : /business|biz/i.test(w) ? "BUSINESS" : /premium/i.test(w) ? "PREMIUM" : "ECONOMY";

/**
 * A cabin for each way (TDIS, 2026-12-17): when the words before "return"
 * name one cabin and the words after it name another, the return gets its
 * own. A cabin written only once is for the whole trip.
 */
export function legCabins(
  cabin: BookingRequest["cabin"],
  message: string,
  returnDate: string | null
): { cabin: BookingRequest["cabin"]; returnCabin: BookingRequest["cabin"] | null } {
  if (!returnDate) return { cabin, returnCabin: null };
  const text = withoutQuotedEconomy(message);
  const m = /\b(return(?:ing)?|coming back|back)\b/i.exec(text);
  if (!m) return { cabin, returnCabin: null };
  const before = [...text.slice(0, m.index).matchAll(CABIN_WORD)].map((x) => cabinOfWord(x[1]!));
  const after = [...text.slice(m.index).matchAll(CABIN_WORD)].map((x) => cabinOfWord(x[1]!));
  if (!before.length || !after.length) return { cabin, returnCabin: null };
  const out = before.at(-1)!;
  const back = after[0]!;
  return back === out ? { cabin: out, returnCabin: null } : { cabin: out, returnCabin: back };
}

/** Economy unless premium or business is asked. */
export function cabinFrom(ai: unknown, text: string): BookingRequest["cabin"] {
  const v = typeof ai === "string" ? ai.toLowerCase() : "";
  if (v === "first") return "FIRST";
  if (v === "business") return "BUSINESS";
  if (v === "premium") return "PREMIUM";
  if (v === "economy") return "ECONOMY";
  if (/\bfirst\s*class\b/i.test(text)) return "FIRST";
  if (/\b(business|biz)\b/i.test(text)) return "BUSINESS";
  if (/\bpremium\b/i.test(text)) return "PREMIUM";
  return "ECONOMY";
}

/**
 * A name two or more passengers on the booking share is their surname (TDIS,
 * 2026-12-22): "Ibrahim Keshinro, Keshinro Gafar" → both KESHINRO. The name
 * most passengers share wins; on a tie, one already read as a surname.
 * Never over a surname written in capitals: "HAKEEM BELLO Zainab" and her
 * sister both keep the two (TDIS, 2026-12-30).
 */
export function sharedSurname<T extends { firstName: string; lastName: string }>(passengers: T[]): T[] {
  if (passengers.length < 2) return passengers;
  const words = (p: T) => `${p.firstName} ${p.lastName}`.split(/\s+/).filter((w) => w.length > 1 && !/^(?:dr|mr|mrs|ms|miss|mstr|master|chd|inf)\.?$/i.test(w));
  const count = new Map<string, number>();
  for (const p of passengers) for (const w of new Set(words(p).map((x) => x.toLowerCase()))) count.set(w, (count.get(w) ?? 0) + 1);
  const isSurname = (w: string) => passengers.some((p) => p.lastName.toLowerCase() === w);
  const best = Array.from(count.entries())
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || Number(isSurname(b[0])) - Number(isSurname(a[0])))[0]?.[0];
  if (!best) return passengers;
  return passengers.map((p) => {
    if (surnameInCapitals(p)) return p;
    const all = words(p);
    const shared = all.find((w) => w.toLowerCase() === best);
    if (!shared || p.lastName.toLowerCase() === best) return p;
    const rest = all.filter((w) => w !== shared);
    if (!rest.length) return p;
    return { ...p, lastName: shared, firstName: rest.join(" ") };
  });
}

/** The surname written into the first name too ("AFE Efemesan Theresa" / "Theresa"): keep it in one place. */
export function fixRepeatedSurname<T extends { firstName: string; lastName: string }>(p: T): T {
  const words = p.firstName.split(" ");
  if (words.length < 2 || !p.lastName) return p;
  const last = p.lastName.toLowerCase();
  if (words[words.length - 1].toLowerCase() !== last && words[0].toLowerCase() !== last) return p;
  // Which word is the real surname: those written in capitals win.
  const caps = words.filter(isCaps);
  if (caps.length > 0 && caps.length < words.length) return { ...p, lastName: caps.join(" "), firstName: words.filter((w) => !isCaps(w)).join(" ") };
  return { ...p, firstName: words.filter((w) => w.toLowerCase() !== last).join(" ") };
}

const WRITTEN_CRANE: Record<string, RegExp> = {
  AIRPEACE: /\bair\s*-?peace\b|\bp4\s?-?\d{3,4}\b/,
  AERO: /\baero(?:\s*contractors?)?\b|\bn2\s?-?\d{3,4}\b/,
  IBOM: /\bibom(?:\s*-?air)?\b|\bibomair\b|\bqi\s?-?\d{3,4}\b/,
  ARIK: /\barik(?:\s*air)?\b|\bw3\s?-?\d{3,4}\b/,
};
function writtenCraneAirline(t: string): DeskAirline | null {
  return (Object.keys(WRITTEN_CRANE).find((id) => WRITTEN_CRANE[id]!.test(t)) as DeskAirline | undefined) ?? null;
}

function airlineFromText(text: string): DeskAirline | null {
  const t = text.toLowerCase();
  // Air Peace, Aero, Ibom and Arik only when written out: "Mr Peace" is close
  // enough to "airpeace" for the typo-tolerant names, and Arike or Ibomo are
  // names too.
  const written = writtenCraneAirline(t);
  const named = findAirlineNames(t)
    .ids.map((id) => toDeskAirline(id))
    .find((id) => id && (!(id in WRITTEN_CRANE) || written === id));
  if (named) return named;
  if (written) return written; // a flight number ("QI 556") the names don't cover
  if (/\bunited\b/.test(t)) return "UNITED";
  if (/\benugu\s*air\b/.test(t)) return "ENUGU";
  if (/\brano\b/.test(t)) return "RANO";
  if (/\bxe\s*-?jet\b/.test(t)) return "XEJET";
  if (/\bvalue\s*-?jet\b/.test(t)) return "VALUEJET";
  if (/\boverland\b|\bof\s?-?1\d{3}\b/.test(t)) return "OVERLAND";
  return null;
}

/**
 * The address alone, without the sentence around it: "name@gmail.com." was
 * refused by Air Peace, "Email is not valid" (TDIS, 2026-12-26).
 */
export function cleanEmail(raw: string): string {
  const found = /[A-Za-z0-9_%+'-][A-Za-z0-9._%+'-]*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/.exec(raw)?.[0] ?? raw;
  return found.trim().toLowerCase();
}

/** "21 Dec 2026" */
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** What still has to come from the customer before the control room is asked. */
export function missingDetails(req: BookingRequest, today = lagosToday()): string[] {
  const missing: string[] = [];
  if (!req.airline) {
    missing.push(
      req.airlineText
        ? `airline — we book on hold for ${DESK_AIRLINES.filter((a) => a !== "UNITED_USF").map((a) => STAFF_LOGIN_AIRLINE_NAMES[a]).join(", ")} (not ${req.airlineText})`
        : "airline"
    );
  }
  if (!req.origin || !req.destination) missing.push("route (from and to)");
  if (!req.date) missing.push("travel date");
  else if (req.date < today) missing.push(`travel date (${dayLabel(req.date)} has passed)`);
  else if (tooFarAhead(req.date, today)) missing.push(`travel date (${dayLabel(req.date)} is more than 12 months ahead)`);
  if (req.returnDate && req.date && req.returnDate < req.date) missing.push("return date (it's before the departure)");
  else if (req.returnDate && tooFarAhead(req.returnDate, today)) missing.push(`return date (${dayLabel(req.returnDate)} is more than 12 months ahead)`);
  if (req.passengers.length === 0) missing.push(req.airline === "VALUEJET" ? "passenger name (first and last)" : "passenger name with title (Mr/Mrs/Ms)");
  for (const p of req.passengers) {
    const name = `${p.firstName} ${p.lastName}`.trim();
    if (!p.firstName || !p.lastName) missing.push(`full name (first and last) for ${name || "a passenger"}`);
    // ValueJet takes an adult's two names alone (TDIS, 2026-12-26); a child's is written MSTR or MISS there.
    if (!p.title && (p.type || req.airline !== "VALUEJET")) missing.push(p.type ? `Master or Miss for ${name}` : `title (Mr/Mrs/Ms/Miss) for ${name}`);
    if (req.airline === "OVERLAND") {
      // An adult's date of birth is not asked for: one is filled in when booking (TDIS, 2026-12-24).
      if (p.type && !p.dateOfBirth && !p.dateOfBirthIssue) missing.push(`date of birth for ${name || "the passenger"}`);
      // Its site won't go on without one (TDIS, 2026-12-31). Not seen yet whether an infant needs it.
      if (p.type !== "INFANT" && !/^\d{6}$/.test(p.nin ?? "")) missing.push(`last 6 digits of NIN for ${name || "the passenger"}`);
      if (p.title === "Dr") missing.push(`Mr, Mrs, Ms or Miss for ${name} (Overland has no plain Dr)`);
    }
    if (p.dateOfBirthIssue) missing.push(`date of birth for ${name} (${p.dateOfBirthIssue})`);
  }
  const adults = req.passengers.filter((p) => !p.type).length;
  const infants = req.passengers.filter((p) => p.type === "INFANT").length;
  if (req.passengers.length > 0 && adults === 0) missing.push("an adult travelling with the child or infant");
  else if (infants > adults) missing.push("one adult for each infant (an infant sits on an adult's lap)");
  if (req.airline === "OVERLAND" && req.futureFare) missing.push("another airline for Future Fare (Overland has none)");
  if (!req.phone) missing.push("phone number");
  else if (req.airline === "OVERLAND" && !nigerianPhoneIn(req.phone)) missing.push("Nigerian phone number");
  if (!req.email) missing.push("email address");
  return missing;
}

/**
 * A partner group's default contact, written in its WhatsApp group
 * description: fills ONLY what the request itself left out. A phone or email
 * sent with the request always wins; with neither in the request nor the
 * description, the customer is still asked.
 */
export function fillContactDefaults(req: BookingRequest, description: string | null | undefined): BookingRequest {
  const desc = (description ?? "").trim();
  if (!desc) return req;
  const phoneRaw = req.phone ? null : nigerianPhoneIn(desc);
  const emailRaw = req.email ? null : (EMAIL_SEARCH_RE.exec(desc)?.[0] ?? null);
  return {
    ...req,
    phone: req.phone ?? (phoneRaw ? (normalizePhone(phoneRaw) ?? phoneRaw.trim()) : null),
    email: req.email ?? (emailRaw ? cleanEmail(emailRaw) : null),
  };
}

/**
 * A Nigerian mobile number in free text (080..., 070..., 090..., 091..., or
 * +234 / 234 forms), and nothing else: a group description can also hold a
 * 10-digit bank account number, which must never be taken as the phone.
 */
export function nigerianPhoneIn(text: string): string | null {
  for (const candidate of text.match(/\+?\d[\d -]{8,17}\d/g) ?? []) {
    const digits = candidate.replace(/\D/g, "");
    if (/^0[789][01]\d{8}$/.test(digits) || /^234[789][01]\d{8}$/.test(digits)) return candidate.trim();
  }
  return null;
}

const nameKey = (p: BookingPassenger) => `${p.firstName} ${p.lastName}`.toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");

// ─── changes replying to an earlier request ─────────────────────────────

/**
 * A request sent again with changes (TDIS, 2026-12-15): "B 20 Dec 4pm"
 * replying to an earlier B request, ticket or ID card. Everything the reply
 * gives replaces the earlier detail; the rest is kept.
 * changesText: the reply's own words, to tell whether it names a cabin
 * (the reader returns Economy when none is named).
 */
export function mergeBookingRequest(base: BookingRequest, changes: BookingRequest, changesText: string): BookingRequest {
  const routeChanged = !!(changes.origin || changes.destination);
  const airline = changes.airline || changes.airlineText ? { airline: changes.airline, airlineText: changes.airline ? null : changes.airlineText } : { airline: base.airline, airlineText: base.airlineText };
  return {
    ...airline,
    origin: routeChanged ? (changes.origin ?? base.origin) : base.origin,
    destination: routeChanged ? (changes.destination ?? base.destination) : base.destination,
    date: changes.date ?? base.date,
    time: changes.time ?? base.time,
    returnDate: changes.returnDate ?? base.returnDate,
    returnTime: changes.returnTime ?? (changes.returnDate ? null : base.returnTime),
    cabin: /\b(economy|premium|business|biz|first\s*class)\b/i.test(changesText) ? changes.cabin : base.cabin,
    ...(base.returnCabin || changes.returnCabin
      ? { returnCabin: /\b(economy|premium|business|first\s*class)\b/i.test(changesText) ? (changes.returnCabin ?? null) : (base.returnCabin ?? null) }
      : {}),
    // Names sent again without the dates of birth keep the ones given before.
    passengers:
      changes.passengers.length > 0
        ? changes.passengers.map((p) => {
            const same = p.dateOfBirth || p.type ? undefined : base.passengers.find((b) => !b.type && b.dateOfBirth && nameKey(b) === nameKey(p));
            return same ? { ...p, dateOfBirth: same.dateOfBirth } : p;
          })
        : base.passengers,
    phone: changes.phone ?? base.phone,
    email: changes.email ?? base.email,
    ...(base.futureFare || changes.futureFare ? { futureFare: true } : {}),
  };
}
