import { AIRLINE_NAMES, findAirlineNames } from "@/flights/lib/airlines";
import type { ConversationSlots } from "../core/types";
import { AIRPORT_ALIASES } from "../parser/aliases";
import { lagosDateString } from "../deposits/lagosDate";
import { todayForAi } from "../parser/weekdayDate";
import type { ChatMessage } from "./llmClient";

// What may go to Google's FREE plan (TDIS, 2026-12-30: quotes and news only,
// customer details stay off it). Google's terms say its staff may read what is
// sent there. So this lists what IS allowed: every word must be a known flight
// word, a city or an airline. Any other word could be somebody's name, and the
// message then goes to the other providers only. The chat's history, the staff
// notes and the passenger details it remembers are never included.

const FLIGHT_WORDS = new Set(
  (
    "a an the and or with for from to on at in by of about is are there any what whats which how much me i we you my can could do does have show find get give send " +
    "check see look need want like please pls plz kindly quote quotes q price prices fare fares cost cheap cheaper cheapest lowest best available availability " +
    "flight flights fly flying ticket tickets trip travel travelling traveling going go leaving leave departing arriving return returning round way one oneway direct nonstop " +
    "today tomorrow tmrw tonight next this coming week weekend morning afternoon evening night noon before after around by date day time am pm hrs " +
    "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun " +
    "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec st nd rd th " +
    "adult adults child children infant infants pax person persons people passenger passengers two three four five six seven eight nine ten " +
    "economy business premium class cabin all other others airline airlines air airport hi hello good thanks thank ok okay"
  ).split(" ")
);
const CITY_WORDS = new Set(Object.keys(AIRPORT_ALIASES).flatMap((name) => name.toLowerCase().split(/[^a-z]+/)).filter(Boolean));
const CITIES = Object.keys(AIRPORT_ALIASES).map((name) => new RegExp(`(?<![a-z])${name.toLowerCase().replace(/[^a-z]+/g, "[^a-z]+")}(?![a-z])`));
const AIRLINE_WORDS = new Set([...Object.values(AIRLINE_NAMES), "valuejet xejet airpeace ibomair ranoair usf"].join(" ").toLowerCase().split(/[^a-z]+/));

/** Nothing in the message but a flight question. */
function onlyFlightWords(message: string): boolean {
  const text = message.toLowerCase();
  // A phone, booking or ID number, an email, or letters and digits together (a PNR).
  if (/@/.test(text) || text.replace(/20\d\d-\d\d-\d\d/g, " ").match(/\d[\d\s().+-]*\d/g)?.some((n) => n.replace(/\D/g, "").length > 8)) return false;
  if (/\d{5,}/.test(text)) return false;
  const words = text.match(/[\p{L}\p{N}'’]+/gu) ?? [];
  return words.every((w) => {
    if (/^\d+$/.test(w)) return true;
    const word = /^\d{1,4}(st|nd|rd|th|am|pm|hrs?|pax|adults?|child|children|infants?|jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)$/.test(w) ? "" : w;
    return !word || FLIGHT_WORDS.has(word) || CITY_WORDS.has(word) || AIRLINE_WORDS.has(word);
  });
}

const FLIGHT_SLOTS = ["origin", "destination", "date", "returnDate", "isRoundTrip", "adults", "children", "infants", "airline", "cabinClass"] as const;
/** Everything else remembered is about a passenger or a booking, except these. */
const HARMLESS_SLOTS = new Set<string>([...FLIGHT_SLOTS, "timeOfDay"]);

/** The question for the free plan, or null when it must not go there. */
export function plainQuoteMessages(message: string, slots: ConversationSlots, today = new Date()): ChatMessage[] | null {
  const booking = Object.entries(slots).some(([key, value]) => !HARMLESS_SLOTS.has(key) && value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0));
  if (booking || !onlyFlightWords(message)) return null;
  if (!CITIES.some((city) => city.test(message.toLowerCase())) && findAirlineNames(message.toLowerCase()).ids.length === 0) return null;

  const known = Object.fromEntries(FLIGHT_SLOTS.map((key) => [key, slots[key]]).filter(([, value]) => value !== null && value !== undefined));
  return [
    {
      role: "system",
      content: `You read flight price questions for a Nigerian travel agency. Today is ${todayForAi(lagosDateString(today))}.
Already known from earlier in the chat: ${JSON.stringify(known)}. Keep what the new message doesn't change.
Answer with JSON only:
{"intent": "FLIGHT_SEARCH_ONE_WAY" | "FLIGHT_SEARCH_ROUND_TRIP" | "UNKNOWN",
 "entities": {"origin": IATA code or null, "destination": IATA code or null, "date": "YYYY-MM-DD" or null, "returnDate": "YYYY-MM-DD" or null,
  "adults": number or null, "children": number or null, "infants": number or null, "airline": name as written or null, "cabinClass": as written or null},
 "missingRequiredSlots": those of "origin", "destination", "date" that are still not known,
 "reply": one short polite sentence; when something is missing, ask for it}
Dates are in the future. Never guess a city or a date that wasn't given. UNKNOWN when it isn't a question about flights.`,
    },
    { role: "user", content: message },
  ];
}
