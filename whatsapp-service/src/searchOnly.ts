import { SEARCH_ONLY_MODE } from "./config";
import { askAssistant } from "./assistantClient";
import { mentionsBot, stripTrigger } from "./messageHandler";
import type { IncomingMessage, MessageSender } from "./messageHandler";

// Search-only mode (BOT_MODE=search-only on this WhatsApp number's
// deployment). The bot does ONE thing: flight search.
//   - Groups: no @tdisbot tag needed — any message that names a route AND a
//     date is treated as a search request ("Copy", then the results).
//     Tagged messages are answered too. Everything else is ignored silently.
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

// Route (two different places) + a date = a flight search request.
export function looksLikeFlightSearch(text: string): boolean {
  return placesIn(text).size >= 2 && hasDate(text);
}

function keepTyping(setTyping: () => Promise<void>): () => void {
  setTyping().catch(() => {});
  const timer = setInterval(() => setTyping().catch(() => {}), 8_000);
  return () => clearInterval(timer);
}

export async function handleSearchOnlyMessage(msg: IncomingMessage, sender: MessageSender): Promise<void> {
  const tagged = msg.isGroup && mentionsBot(msg.text);
  const message = tagged ? stripTrigger(msg.text) : msg.text.trim();
  if (!message) return;

  const isSearch = looksLikeFlightSearch(message);
  console.log(`[search-only] tagged=${tagged} routeAndDate=${isSearch} places=${[...placesIn(message)].join("/") || "-"} date=${hasDate(message)}`);
  // Groups: answer search-shaped messages (tagged or not) and tagged
  // messages; stay silent on ordinary group chatter.
  if (msg.isGroup && !isSearch && !tagged) return;

  const reply = (text: string) =>
    sender.sendText(msg.chatId, text).catch((err) => console.error(`[whatsapp] reply failed for chat ${msg.chatId}:`, err));

  if (isSearch) await reply("Copy");

  const stopTyping = keepTyping(() => sender.setTyping(msg.chatId));
  try {
    const result = await askAssistant(`whatsapp:${msg.chatId}`, msg.senderName, message, { searchOnly: true });
    stopTyping();
    await reply(result.reply);
  } catch (err) {
    stopTyping();
    console.error(`[whatsapp] search-only assistant call failed for chat ${msg.chatId}:`, err);
    await reply("Sorry, unable to reach the airline sites. Can you try again later?");
  }
}
