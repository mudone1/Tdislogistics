import { SEARCH_ONLY_MODE } from "./config";
import { askAssistant, askReturnLeg, type ManualQuote } from "./assistantClient";
import { mentionsBot, stripTrigger } from "./messageHandler";
import type { IncomingMessage, MessageSender } from "./messageHandler";
import { replyText } from "./monitoring";

// Search-only mode (BOT_MODE=search-only on this WhatsApp number's
// deployment). The bot does ONE thing: flight search.
//   - Groups: only on request — a message starting with "Q" ("Q Abuja to
//     Lagos tomorrow"), a bare "Q" replying to a message (that message is
//     searched), or a message tagging the bot. Everything else is ignored
//     silently, route or not.
//   - Private chats: every message goes to the assistant.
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

/** What a group message asks to be quoted, or null when it doesn't ask. */
export function groupQuoteRequest(text: string, quotedText: string | undefined, tagged: boolean): string | null {
  if (isBareQuoteTrigger(text)) return quotedText?.trim() ? stripQuoteTrigger(quotedText) || quotedText.trim() : null;
  if (isQuoteTrigger(text)) return stripQuoteTrigger(text);
  if (tagged) return stripTrigger(text);
  return null;
}

function keepTyping(setTyping: () => Promise<void>): () => void {
  setTyping().catch(() => {});
  const timer = setInterval(() => setTyping().catch(() => {}), 8_000);
  return () => clearInterval(timer);
}

// Told when a quote needs staff (international, no prices online); the
// WhatsApp service posts it to the control room.
export type ManualQuoteAlert = (chatId: string, isGroup: boolean, quote: ManualQuote) => Promise<void>;

export async function handleSearchOnlyMessage(msg: IncomingMessage, sender: MessageSender, onManualQuote?: ManualQuoteAlert): Promise<void> {
  const tagged = msg.isGroup && mentionsBot(msg.text);
  const asked = msg.isGroup ? groupQuoteRequest(msg.text, msg.quotedText, tagged) : msg.text.trim();
  if (asked === null) {
    // Groups answer only on Q (or a tag), so ordinary chatter and booking
    // details that mention a route are left alone.
    sender.markInbound?.("IGNORED", "group_no_q");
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
  const turn = queue.tail.then(() => runSearchOnly(msg, message, reply, sender, onManualQuote));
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
  sender: MessageSender,
  onManualQuote?: ManualQuoteAlert
): Promise<void> {
  const sessionKey = `whatsapp:${msg.chatId}`;
  let stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  let followUp: Awaited<ReturnType<typeof askAssistant>>["followUp"];
  try {
    // Round trips come back as two messages: the outbound quote now, then
    // the return quote from a second request (see askReturnLeg).
    const result = await askAssistant(sessionKey, msg.senderName, message, { searchOnly: true, splitRoundTrip: true });
    stopTyping();
    await reply(result.reply);
    followUp = result.followUp;
    if (result.manualQuote && onManualQuote) {
      await onManualQuote(msg.chatId, msg.isGroup, result.manualQuote).catch((err) => console.error("[search-only] manual quote alert failed:", err));
    }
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
