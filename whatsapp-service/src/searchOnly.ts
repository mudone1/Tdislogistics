import { SEARCH_ONLY_MODE } from "./config";
import { AIRLINE_NAMES, airlinesNamedIn, findAirlineNames } from "../../src/flights/lib/airlines";
import { askAssistant, askReturnLeg } from "./assistantClient";
import { mentionsBot, stripTrigger } from "./messageHandler";
import type { IncomingMessage, MessageSender } from "./messageHandler";
import { replyText } from "./monitoring";

// Search-only mode (BOT_MODE=search-only on this WhatsApp number's
// deployment). The bot does ONE thing: flight search.
//   - Groups: only on request — a message starting with "Q" ("Q Abuja to
//     Lagos tomorrow"), a bare "Q" replying to a message (that message is
//     searched), or a message tagging the bot. Everything else is ignored
//     silently, route or not.
//   - Private chats: the same rule as groups (Q, a tag, or the answer to
//     a question the bot just asked); anything else gets no reply.
//   - The assistant is called with searchOnly, so holds, balance syncs,
//     sales reports, settings and small talk get a fixed "search only"
//     reply instead of being acted on.
//   - Images, deposit tracking, balance updates, Help Center: not handled.
export { SEARCH_ONLY_MODE };

// Canonical airport code for each name/code people type. Nigerian
// airports plus common international destinations.
const PLACE_NAMES: Record<string, string> = {
  lagos: "LOS", abuja: "ABV", "port harcourt": "PHC", "portharcourt": "PHC", ph: "PHC", phc: "PHC",
  kano: "KAN", enugu: "ENU", calabar: "CBQ", ilorin: "ILR", jos: "JOS", maiduguri: "MIU",
  owerri: "QOW", imo: "QOW", sokoto: "SKO", benin: "BNI", akure: "AKR", yola: "YOL",
  asaba: "ABB", kaduna: "KAD", gombe: "GMO", ibadan: "IBA", uyo: "QUO", "akwa ibom": "QUO",
  warri: "QRW", katsina: "DKA", bauchi: "BCU", minna: "MXJ", yenagoa: "BIA", bayelsa: "BIA",
  ekiti: "EKK", anambra: "ANA", zaria: "ZAR", accra: "ACC",
  london: "LON", heathrow: "LHR", gatwick: "LGW", dubai: "DXB", doha: "DOH", jeddah: "JED",
  medina: "MED", madinah: "MED", istanbul: "IST", cairo: "CAI", "addis ababa": "ADD", addis: "ADD",
  nairobi: "NBO", riyadh: "RUH", johannesburg: "JNB", joburg: "JNB", paris: "CDG",
  amsterdam: "AMS", frankfurt: "FRA", "new york": "JFK", houston: "IAH", atlanta: "ATL",
  toronto: "YYZ", manchester: "MAN", birmingham: "BHX", dakar: "DKR", abidjan: "ABJ",
  banjul: "BJL", freetown: "FNA", monrovia: "ROB", douala: "DLA", kigali: "KGL",
  casablanca: "CMN", lome: "LFW", cotonou: "COO", "sao tome": "TMS", washington: "IAD",
  "cape town": "CPT", mumbai: "BOM", "new delhi": "DEL", delhi: "DEL", beijing: "PEK",
  guangzhou: "CAN", "kuala lumpur": "KUL",
};

// Airports that belong to the same city count as ONE place, so "London
// Heathrow tomorrow" isn't mistaken for a two-place route.
const SAME_CITY: Record<string, string> = { LHR: "LON", LGW: "LON", LCY: "LON" };
const cityOf = (code: string) => SAME_CITY[code] ?? code;

// Codes that are safe to match in any case ("abv los", "ABV-LOS").
const CODES_ANY_CASE = new Set([
  "LOS", "ABV", "PHC", "KAN", "ENU", "CBQ", "ILR", "MIU", "QOW", "SKO", "BNI", "AKR", "YOL",
  "ABB", "KAD", "GMO", "QUO", "QRW", "DKA", "BCU", "MXJ", "BIA", "EKK",
  "LHR", "LGW", "DXB", "IST", "NBO", "RUH", "JNB", "CDG", "AMS", "FRA", "JFK",
  "IAH", "ATL", "YYZ", "BHX", "DKR", "ABJ", "BJL", "FNA", "DLA", "KGL", "CMN", "LFW",
  "COO", "IAD", "CPT", "BOM", "PEK", "KUL",
]);
// Codes that are also ordinary English words — only matched when typed in
// capitals ("MAN", "ADD", "MED", "CAN", "ACC", ...).
const CODES_UPPERCASE_ONLY = new Set(["ROB", "ANA", "DOH", "JED", "DEL", "MAN", "ADD", "MED", "CAI", "ACC", "CAN", "TMS", "ZAR", "IBA", "JOS", "LCY"]);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NAME_PATTERN = new RegExp(
  `\\b(${Object.keys(PLACE_NAMES)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join("|")})\\b`,
  "gi"
);

function placesIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const m of text.matchAll(NAME_PATTERN)) found.add(cityOf(PLACE_NAMES[m[1].toLowerCase()]));
  for (const m of text.matchAll(/\b([A-Za-z]{3})\b/g)) {
    const word = m[1];
    const upper = word.toUpperCase();
    if (CODES_ANY_CASE.has(upper) || (CODES_UPPERCASE_ONLY.has(upper) && word === upper)) found.add(cityOf(upper));
  }
  return found;
}

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAYS = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DATE_PATTERNS: RegExp[] = [
  /\b(today|tonight|tomorrow|tmr|tmrw|tomoro|tommorow|tomorow|2moro|2mrw|next\s+tomorrow|day\s+after\s+tomorrow|this\s+weekend|next\s+week(?:end)?)\b/i,
  new RegExp(`\\b(?:this|next|coming)?\\s*(?:${WEEKDAYS})\\b`, "i"),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?(?:${MONTHS})\\b`, "i"),
  new RegExp(`\\b(?:${MONTHS})\\.?\\s*\\d{1,2}(?:st|nd|rd|th)?\\b`, "i"),
  /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/,
  /\b\d{4}-\d{2}-\d{2}\b/,
  /\b(?:on\s+the\s+)?\d{1,2}(?:st|nd|rd|th)\b/i,
];

function hasDate(text: string): boolean {
  return DATE_PATTERNS.some((p) => p.test(text));
}

// A known place joined to ANY other place by "to" / "-" / "→" counts as a
// route too, so destinations missing from the list above still work
// ("Abuja to SEZ", "ABV-SEZ", "Lagos to Seychelles"). Ordinary words after
// "to" ("Lagos to see the client") don't count.
const KNOWN_PLACE_ALT = [
  ...Object.keys(PLACE_NAMES).map(escapeRegex),
  ...Array.from(CODES_ANY_CASE),
].sort((a, b) => b.length - a.length).join("|");
const CONNECTOR = "(?:\\s+to\\s+|\\s*(?:-|–|—|→|>|/)\\s*)";
const KNOWN_THEN_OTHER = new RegExp(`\\b(?:${KNOWN_PLACE_ALT})${CONNECTOR}([A-Za-z]{3,})\\b`, "gi");
// Unknown place BEFORE a known one: "SEZ-ABV" anywhere, but "X to Abuja"
// only at the start of the message or after "from" — otherwise ordinary
// sentences ("send the report to Abuja") would look like routes.
const OTHER_DASH_KNOWN = new RegExp(`\\b([A-Za-z]{3,})\\s*(?:-|–|—|→|>|/)\\s*(?:${KNOWN_PLACE_ALT})\\b`, "gi");
const OTHER_TO_KNOWN = new RegExp(`(?:^\\s*|\\bfrom\\s+)([A-Za-z]{3,})\\s+to\\s+(?:${KNOWN_PLACE_ALT})\\b`, "gi");
const NOT_A_PLACE = new Set([
  "the", "see", "meet", "met", "get", "got", "buy", "pick", "come", "go", "going", "check", "send", "sent", "call",
  "work", "office", "church", "school", "home", "airport", "bank", "market", "hotel", "visit", "attend", "travel",
  "fly", "and", "with", "from", "for", "you", "your", "our", "them", "him", "her", "this", "that", "there", "here",
  "today", "tomorrow", "tonight", "flight", "flights", "price", "fare", "fares", "ticket", "tickets", "which", "what",
  "when", "who", "how", "please", "pls", "abeg", "oga", "boss", "sir", "madam",
]);

function hasOpenRoute(text: string): boolean {
  for (const re of [KNOWN_THEN_OTHER, OTHER_DASH_KNOWN, OTHER_TO_KNOWN]) {
    for (const m of text.matchAll(re)) {
      if (!NOT_A_PLACE.has(m[1].toLowerCase())) return true;
    }
  }
  return false;
}

// Route + a date = a flight search request.
export function looksLikeFlightSearch(text: string): boolean {
  if (!hasDate(text)) return false;
  return placesIn(text).size >= 2 || hasOpenRoute(text);
}

// "Q ..." asks for a quote in a group; a bare "Q" replying to a message
// asks for a quote on that message.
export function isQuoteTrigger(text: string): boolean {
  return /^\s*q(?:\s*[:,.\-]\s*|\s+)\S/i.test(text);
}
export function isBareQuoteTrigger(text: string): boolean {
  return /^\s*q\s*[.!]?\s*$/i.test(text);
}
export function stripQuoteTrigger(text: string): string {
  return text.replace(/^\s*q(?:\s*[:,.\-]\s*|\s+)/i, "").trim();
}

function isBookingRequest(text: string): boolean {
  return /^\s*m?b(?:\s*[:,.\-]\s*|\s+)\S/i.test(text);
}

/**
 * The quote for a request a Q replies to (TDIS, 2026-12-18): its route, date
 * and time, never its names or contacts. Bare Q: the airline the request
 * names, else every airline. "Q all": every airline, every cabin. "Q ValueJet": that
 * airline. Anything else in the Q (a date, a time) replaces the request's.
 */
export function quoteOfRequest(request: string, q: string): string {
  const qAll = /^\s*all\b/i.test(q);
  const qAirlines = airlinesNamedIn(q);
  const body = request.replace(/^\s*m?b(?:\s*[:,.\-]\s*|\s+)/i, "");
  const ownAirlines = airlinesNamedIn(body);
  const keepOwn = !qAll && qAirlines.length === 0 && ownAirlines.length > 0;
  const trip = (keepOwn ? body : findAirlineNames(body).rest)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
    .replace(/\+?\d[\d\s-]{8,}\d/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  const changes = findAirlineNames(q.replace(/^\s*all\b/i, "")).rest.replace(/[ \t]+/g, " ").trim();
  const on = qAirlines.length ? `on ${qAirlines.map((id) => AIRLINE_NAMES[id] ?? id).join(" and ")}` : keepOwn ? "on the airline it names" : "on every airline";
  return [
    `Quote this trip ${on} (route, date and time only; ignore any names and contacts):`,
    // "all cabins" is what the site's requestedCabins() looks for (TDIS, 2026-12-19).
    ...(qAll ? ["Show all cabins."] : []),
    trip,
    ...(changes ? ["", "With these changes (they replace the trip's details):", changes] : []),
  ].join("\n");
}

/** A message a Q can quote: a B, or anything naming a place or a date. */
function isRequestToQuote(text: string): boolean {
  return isBookingRequest(text) || (!isQuoteTrigger(text) && (placesIn(text).size > 0 || hasOpenRoute(text) || looksLikeFlightSearch(text)));
}

/** An earlier request (or quote) to search again, with a reply's changes replacing its details. */
export function withChanges(earlier: string, changes: string): string {
  return `Earlier request:\n${earlier}\n\nSearch it again with these changes (they replace the earlier details; keep everything else as it was):\n${changes}`;
}

/** What a group message asks to be quoted, or null when it doesn't ask. */
export function groupQuoteRequest(text: string, quotedText: string | undefined, tagged: boolean): string | null {
  // Q replying to a request (a B, or a customer's message with names and a
  // phone number): its route, date and time only (TDIS, 2026-12-18).
  const quotedReq = quotedText?.trim() ?? "";
  // A bare Q on a plain route (no B, names or contacts) is that message as it is.
  const plain = !isBookingRequest(quotedReq) && !/[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{8,}\d/.test(quotedReq);
  if (quotedReq && isRequestToQuote(quotedReq) && (isQuoteTrigger(text) || (isBareQuoteTrigger(text) && !plain))) {
    return quoteOfRequest(quotedReq, isBareQuoteTrigger(text) ? "" : stripQuoteTrigger(text));
  }
  if (isBareQuoteTrigger(text)) return quotedText?.trim() ? stripQuoteTrigger(quotedText) || quotedText.trim() : null;
  if (isQuoteTrigger(text)) {
    // "Q 22 Dec" replying to an earlier request or quote (TDIS, 2026-12-15):
    // that request again, with the reply's details replacing its own.
    const changes = stripQuoteTrigger(text);
    const quoted = quotedText?.trim() ?? "";
    const earlier = isQuoteTrigger(quoted) ? stripQuoteTrigger(quoted) : quoted;
    if (earlier && (isQuoteTrigger(quoted) || looksLikeFlightSearch(earlier))) return withChanges(earlier, changes);
    return changes;
  }
  // Just the changes replying to an earlier "Q ..." (no Q needed, as for B):
  // only when they carry a date, time or route, so "thanks" stays quiet.
  const quoted = quotedText?.trim() ?? "";
  if (!tagged && isQuoteTrigger(quoted) && hasChangeDetails(text)) return withChanges(stripQuoteTrigger(quoted), text.trim());
  if (tagged) return stripTrigger(text);
  return null;
}

/** A date, a time or a place: a reply that changes a request, not chatter. */
export function hasChangeDetails(text: string): boolean {
  return hasDate(text) || placesIn(text).size > 0 || hasOpenRoute(text) || /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/i.test(text);
}

function keepTyping(setTyping: () => Promise<void>): () => void {
  setTyping().catch(() => {});
  const timer = setInterval(() => setTyping().catch(() => {}), 8_000);
  return () => clearInterval(timer);
}

// The bot asked this person something about their request ("Which
// date?"): their next message within FOLLOW_UP_WINDOW_MS is the answer and
// needs no "Q". One answer per question; a further question opens it again.
const FOLLOW_UP_WINDOW_MS = 15 * 60_000;
const awaitingAnswer = new Map<string, number>();
const followUpKey = (msg: IncomingMessage) => `${msg.chatId}|${msg.senderId ?? msg.chatId}`;

function takeFollowUp(msg: IncomingMessage, now: number): boolean {
  const key = followUpKey(msg);
  const until = awaitingAnswer.get(key);
  if (until === undefined) return false;
  awaitingAnswer.delete(key);
  return until > now;
}

/** After a reply: a question (no prices, ends asking something) waits for this person's answer. */
export function noteBotQuestion(msg: IncomingMessage, reply: string, isFlightSearch: boolean, now = Date.now()): void {
  const key = followUpKey(msg);
  if (!isFlightSearch && reply.trim().slice(-300).includes("?")) awaitingAnswer.set(key, now + FOLLOW_UP_WINDOW_MS);
  else awaitingAnswer.delete(key);
}

// Which text to search, or null to stay silent. Groups AND private chats
// answer only on Q, a tag, or the answer to a question the bot just asked
// this person (TDIS, 2026-12-14: no automatic replies to "Hello" etc.).
export function quoteRequestFor(msg: IncomingMessage, tagged: boolean, now = Date.now()): string | null {
  // "Q USF ..." goes to the control room only (booking desk), never answered here.
  if (/^\s*(?:q|quote)\s*[:,.\-]?\s*usf\b/i.test(msg.text)) return null;
  const asked = groupQuoteRequest(msg.text, msg.quotedText, tagged);
  if (asked !== null) {
    awaitingAnswer.delete(followUpKey(msg));
    return asked;
  }
  return takeFollowUp(msg, now) ? msg.text.trim() : null;
}

export async function handleSearchOnlyMessage(msg: IncomingMessage, sender: MessageSender): Promise<void> {
  const tagged = mentionsBot(msg.text);
  const asked = quoteRequestFor(msg, tagged);
  if (asked === null) {
    // Only Q, a tag or an answer to the bot's question gets a reply, so
    // greetings, chatter and booking details are left alone.
    sender.markInbound?.("IGNORED", msg.isGroup ? "group_no_q" : "private_no_q");
    return;
  }
  const message = asked;
  if (!message) {
    sender.markInbound?.("IGNORED", "empty_after_mention");
    return;
  }

  const isSearch = looksLikeFlightSearch(message);
  console.log(`[search-only] tagged=${tagged} routeAndDate=${isSearch} places=${[...placesIn(message)].join("/") || "-"} date=${hasDate(message)}`);

  const reply = (text: string) =>
    sender.sendText(msg.chatId, text).catch((err) => console.error(`[whatsapp] reply failed for chat ${msg.chatId}:`, err));

  // One search at a time per chat: a group shares one conversation memory,
  // so two searches running together could mix up each other's route and
  // date. Later ones wait their turn; the same message sent again while it
  // is still waiting or running is ignored; past MAX_QUEUED_PER_CHAT the
  // sender is asked to resend in a minute.
  const queue = chatQueues.get(msg.chatId) ?? { tail: Promise.resolve(), size: 0, texts: new Set<string>() };
  chatQueues.set(msg.chatId, queue);
  const textKey = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (queue.texts.has(textKey)) {
    console.log(`[search-only] duplicate of a search already in progress in ${msg.chatId}, ignored`);
    return;
  }
  if (queue.size >= MAX_QUEUED_PER_CHAT) {
    await reply(replyText("search.too_many_queued"));
    return;
  }
  const waitsBehind = queue.size;
  queue.size++;
  queue.texts.add(textKey);
  // Acknowledge now, even when it has to wait its turn.
  if (isSearch) await reply(waitsBehind > 0 ? replyText("search.ack_queued") : replyText("general.ack"));
  const turn = queue.tail.then(() => runSearchOnly(msg, message, reply, sender));
  queue.tail = turn.catch(() => {});
  try {
    await turn;
  } finally {
    queue.size--;
    queue.texts.delete(textKey);
    if (queue.size === 0) chatQueues.delete(msg.chatId);
  }
}

const MAX_QUEUED_PER_CHAT = 3;
const chatQueues = new Map<string, { tail: Promise<void>; size: number; texts: Set<string> }>();

async function runSearchOnly(
  msg: IncomingMessage,
  message: string,
  reply: (text: string) => Promise<void>,
  sender: MessageSender
): Promise<void> {
  const sessionKey = `whatsapp:${msg.chatId}`;
  let stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  let followUp: Awaited<ReturnType<typeof askAssistant>>["followUp"];
  try {
    // Round trips come back as two messages: the outbound quote now, then
    // the return quote from a second request (see askReturnLeg).
    const result = await askAssistant(sessionKey, msg.senderName, message, { searchOnly: true, splitRoundTrip: true });
    stopTyping();
    noteBotQuestion(msg, result.reply, !!result.isFlightSearch);
    await reply(result.reply);
    followUp = result.followUp;
  } catch (err) {
    stopTyping();
    console.error(`[whatsapp] search-only assistant call failed for chat ${msg.chatId}:`, err);
    sender.markInbound?.("FAILED", "assistant_error", err instanceof Error ? err.message : String(err));
    await reply(replyText("search.unreachable"));
    return;
  }
  if (!followUp) return;

  // The return leg: its own request and its own error message — the
  // outbound quote above is already sent whatever happens here.
  console.log(`[search-only] return leg ${followUp.origin}-${followUp.destination} ${followUp.date}`);
  stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  try {
    const returnReply = await askReturnLeg(sessionKey, msg.senderName, followUp, { searchOnly: true });
    stopTyping();
    await reply(returnReply);
  } catch (err) {
    stopTyping();
    console.error(`[whatsapp] return-leg call failed for chat ${msg.chatId}:`, err);
    await reply(replyText("search.return_leg_failed", { origin: followUp.origin, destination: followUp.destination, date: followUp.date }));
  }
}
