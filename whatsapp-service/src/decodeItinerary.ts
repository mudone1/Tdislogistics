import { airport } from "../../src/flights/lib/airports";
import { heading, slanted } from "./partnerNews";

// "x decode" (TDIS, 2026-12-28): replying to flight lines copied from the
// booking system (Galileo, Amadeus or Sabre), the bot writes them the way a
// passenger understands. Rules only, no AI: a time or price is copied, never
// guessed, and a line it can't read is kept as it was written.

const COMMAND = /^\s*(?:@\S+\s+)?x\s*[-:]?\s*decode\b[\s.:!-]*/i;
export const isDecodeCommand = (text: string) => COMMAND.test(text);

const AIRLINES: Record<string, string> = {
  AT: "Royal Air Maroc", QR: "Qatar Airways", EK: "Emirates", EY: "Etihad Airways", TK: "Turkish Airlines", ET: "Ethiopian Airlines",
  KQ: "Kenya Airways", MS: "EgyptAir", BA: "British Airways", VS: "Virgin Atlantic", AF: "Air France", KL: "KLM", LH: "Lufthansa",
  LX: "Swiss", OS: "Austrian Airlines", SN: "Brussels Airlines", DL: "Delta Air Lines", UA: "United Airlines", AA: "American Airlines",
  AC: "Air Canada", SV: "Saudia", XY: "Flynas", WB: "RwandAir", SA: "South African Airways", KP: "ASKY Airlines", HF: "Air Côte d'Ivoire",
  AW: "Africa World Airlines", HC: "Air Senegal", ME: "Middle East Airlines", TP: "TAP Air Portugal", IB: "Iberia", AZ: "ITA Airways",
  TU: "Tunisair", AH: "Air Algérie", DT: "TAAG Angola Airlines", TC: "Air Tanzania", UR: "Uganda Airlines", AI: "Air India", "6E": "IndiGo",
  FZ: "flydubai", G9: "Air Arabia", GF: "Gulf Air", KU: "Kuwait Airways", WY: "Oman Air", RJ: "Royal Jordanian", PC: "Pegasus Airlines",
  CZ: "China Southern Airlines", CA: "Air China", MU: "China Eastern Airlines", CX: "Cathay Pacific", SQ: "Singapore Airlines",
  MH: "Malaysia Airlines", TG: "Thai Airways", KE: "Korean Air", NH: "ANA", JL: "Japan Airlines", QF: "Qantas", U2: "easyJet",
  FR: "Ryanair", W6: "Wizz Air", B6: "JetBlue", WS: "WestJet", LO: "LOT Polish Airlines", SK: "SAS", AY: "Finnair", EI: "Aer Lingus",
  P4: "Air Peace", W3: "Arik Air", VK: "ValueJet", QI: "Ibom Air", UN: "United Nigeria",
};

const CITIES: Record<string, string> = {
  DSS: "Dakar", LCY: "London City", STN: "London Stansted", LTN: "London Luton", EDI: "Edinburgh", GLA: "Glasgow", DUB: "Dublin",
  NCL: "Newcastle", BRS: "Bristol", LBA: "Leeds", LPL: "Liverpool", BFS: "Belfast", ABZ: "Aberdeen",
  ORY: "Paris Orly", BRU: "Brussels", MAD: "Madrid", BCN: "Barcelona", LIS: "Lisbon", OPO: "Porto", FCO: "Rome", MXP: "Milan", LIN: "Milan Linate",
  VCE: "Venice", MUC: "Munich", BER: "Berlin", DUS: "Düsseldorf", HAM: "Hamburg", STR: "Stuttgart", CGN: "Cologne", ZRH: "Zurich", GVA: "Geneva",
  VIE: "Vienna", CPH: "Copenhagen", ARN: "Stockholm", OSL: "Oslo", HEL: "Helsinki", WAW: "Warsaw", PRG: "Prague", BUD: "Budapest",
  ATH: "Athens", LCA: "Larnaca", ECN: "Ercan", MLA: "Malta", OTP: "Bucharest", SOF: "Sofia", MRS: "Marseille", LYS: "Lyon", NCE: "Nice", TLS: "Toulouse",
  SAW: "Istanbul Sabiha Gökçen", ESB: "Ankara", AYT: "Antalya", ADB: "Izmir", TLV: "Tel Aviv", AMM: "Amman", BEY: "Beirut", BGW: "Baghdad",
  KWI: "Kuwait City", BAH: "Bahrain", MCT: "Muscat", DMM: "Dammam", DWC: "Dubai World Central",
  EWR: "Newark (New York)", LGA: "New York LaGuardia", BOS: "Boston", PHL: "Philadelphia", DCA: "Washington Reagan", BWI: "Baltimore", ORD: "Chicago",
  DTW: "Detroit", MSP: "Minneapolis", DFW: "Dallas", AUS: "Austin", SAT: "San Antonio", HOU: "Houston Hobby", MIA: "Miami", FLL: "Fort Lauderdale",
  MCO: "Orlando", TPA: "Tampa", CLT: "Charlotte", RDU: "Raleigh", BNA: "Nashville", IND: "Indianapolis", CMH: "Columbus", CLE: "Cleveland",
  STL: "St. Louis", MCI: "Kansas City", DEN: "Denver", PHX: "Phoenix", LAS: "Las Vegas", LAX: "Los Angeles", SFO: "San Francisco",
  SAN: "San Diego", SEA: "Seattle", PDX: "Portland", SLC: "Salt Lake City", YUL: "Montreal", YOW: "Ottawa", YVR: "Vancouver", YYC: "Calgary",
  YEG: "Edmonton", YWG: "Winnipeg", YHZ: "Halifax", GRU: "São Paulo", GIG: "Rio de Janeiro", EZE: "Buenos Aires", MEX: "Mexico City", CUN: "Cancún",
  RAK: "Marrakech", RBA: "Rabat", TNG: "Tangier", AGA: "Agadir", FEZ: "Fez", ALG: "Algiers", TUN: "Tunis", HBE: "Alexandria", SSH: "Sharm el-Sheikh",
  HRG: "Hurghada", KRT: "Khartoum", JUB: "Juba", EBB: "Entebbe", DAR: "Dar es Salaam", ZNZ: "Zanzibar", JRO: "Kilimanjaro", MBA: "Mombasa",
  LUN: "Lusaka", HRE: "Harare", LLW: "Lilongwe", BLZ: "Blantyre", MPM: "Maputo", WDH: "Windhoek", GBE: "Gaborone", DUR: "Durban", LAD: "Luanda",
  FIH: "Kinshasa", FBM: "Lubumbashi", BZV: "Brazzaville", PNR: "Pointe-Noire", LBV: "Libreville", SSG: "Malabo", NSI: "Yaoundé", NDJ: "N'Djamena",
  NIM: "Niamey", OUA: "Ouagadougou", BKO: "Bamako", CKY: "Conakry", OXB: "Bissau", NKC: "Nouakchott", TMS: "São Tomé", BGF: "Bangui",
  MRU: "Mauritius", SEZ: "Seychelles", TNR: "Antananarivo", ADL: "Adelaide", KMS: "Kumasi",
  PVG: "Shanghai", SHA: "Shanghai Hongqiao", PKX: "Beijing Daxing", SZX: "Shenzhen", HKG: "Hong Kong", CTU: "Chengdu", XMN: "Xiamen", YIW: "Yiwu",
  HGH: "Hangzhou", WUH: "Wuhan", TPE: "Taipei", ICN: "Seoul", NRT: "Tokyo Narita", HND: "Tokyo Haneda", KIX: "Osaka", BKK: "Bangkok",
  HKT: "Phuket", SIN: "Singapore", CGK: "Jakarta", DPS: "Bali", MNL: "Manila", SGN: "Ho Chi Minh City", HAN: "Hanoi", DAC: "Dhaka",
  CCU: "Kolkata", MAA: "Chennai", BLR: "Bengaluru", HYD: "Hyderabad", COK: "Kochi", CMB: "Colombo", MLE: "Malé", KTM: "Kathmandu",
  KHI: "Karachi", LHE: "Lahore", ISB: "Islamabad", IKA: "Tehran", TBS: "Tbilisi", GYD: "Baku", TAS: "Tashkent",
  SYD: "Sydney", MEL: "Melbourne", BNE: "Brisbane", PER: "Perth", AKL: "Auckland",
  ANA: "Anambra", DKA: "Katsina", EKK: "Ekiti", MXJ: "Minna", BIA: "Bayelsa",
};
const city = (code: string) => airport(code)?.city ?? CITIES[code] ?? code;

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAY = 24 * 60 * 60_000;
const DATE = `(\\d{1,2})(${MONTHS.join("|")})`;
const TIME = "(\\d{3,4}[APNM]?)";

// "1 . AT  586 S  29DEC ABVCMN HS1  0650   1045  O   E TU" (Galileo)
// "2  QR1408 Y 29DEC 2 ABVDOH HK1  1 0650 1045  29DEC  E" (Amadeus)
// "1 AT 586S 29DEC T ABVCMN HK1 650A 1045A" (Sabre)
const SEGMENT = new RegExp(
  `^\\s*(?:\\d{1,2}\\s*[.)]?\\s*)?([A-Z]{2}|[A-Z]\\d|\\d[A-Z])\\s*(\\d{1,4})\\s*([A-Z])\\s+${DATE}(?:\\d{2})?\\s+(?:[A-Z\\d]{1,2}\\s+)?([A-Z]{3})\\s*([A-Z]{3})\\*?\\s*([A-Z]{2})(\\d{1,2})\\s+(?:[A-Z\\d]{1,2}\\s+)?${TIME}\\s+([#*+-])?${TIME}(?:([+-])(\\d))?(?:\\s+${DATE})?`,
  "i"
);

interface Segment { airline: string; number: string; cabin: string | null; date: number; from: string; to: string; status: string; seats: number; leave: number; arrive: number; arriveDate: number }

/** "0650", "650A", "1200N" as minutes after midnight. */
function minutes(text: string): number | null {
  const m = text.toUpperCase().match(/^(\d{1,2})(\d{2})([APNM]?)$/);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === "P" || m[3] === "N" ? 12 : 0);
  }
  return h > 23 || Number(m[2]) > 59 ? null : h * 60 + Number(m[2]);
}

/** Midnight of a day written without a year: the next one, or a flight of the last few days. */
function dayOf(day: string, month: string, from: number): number | null {
  const year = new Date(from).getUTCFullYear();
  for (const y of [year - 1, year, year + 1, year + 2]) {
    const at = Date.UTC(y, MONTHS.indexOf(month.toUpperCase()), Number(day));
    if (new Date(at).getUTCDate() === Number(day) && at >= from) return at;
  }
  return null;
}

// Only where the letter is sure: airlines use the others differently, and a
// wrong cabin is worse than none.
const UNSURE: Record<string, string> = { AF: "S", KL: "S", BA: "T", LH: "NG", LX: "NG", OS: "NG", SN: "NG", VS: "SHK" };
function cabin(airline: string, letter: string): string | null {
  if (UNSURE[airline]?.includes(letter)) return null;
  if (letter === "F") return "First Class";
  if ("JC".includes(letter)) return "Business Class";
  return "YBMHQLVSNT".includes(letter) ? "Economy Class" : null;
}

function segment(line: string, today: number): Segment | null {
  const m = line.match(SEGMENT);
  if (!m) return null;
  const [, airline, number, letter, day, month, from, to, status, seats, leaveText, mark, arriveText, sign, plus, arriveDay, arriveMonth] = m;
  const leave = minutes(leaveText);
  const arrive = minutes(arriveText);
  const date = dayOf(day, month, today - 3 * DAY);
  if (leave === null || arrive === null || date === null) return null;
  // Written arrival day first, then the marks, then the clock itself.
  let days = arrive < leave ? 1 : 0;
  if (mark === "#" || mark === "+") days = 1;
  else if (mark === "*") days = 2;
  else if (mark === "-") days = -1;
  if (plus) days = Number(plus) * (sign === "-" ? -1 : 1);
  let arriveDate = date + days * DAY;
  if (arriveDay) {
    const written = dayOf(arriveDay, arriveMonth, date - DAY);
    if (written !== null && written - date <= 3 * DAY) arriveDate = written;
  }
  const code = airline.toUpperCase();
  return { airline: code, number, cabin: cabin(code, letter.toUpperCase()), date, from: from.toUpperCase(), to: to.toUpperCase(), status: status.toUpperCase(), seats: Number(seats), leave, arrive, arriveDate };
}

const clock = (min: number) => `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, "0")} ${min < 720 ? "AM" : "PM"}`;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = (n: number) => `${n}${n > 10 && n < 14 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
const dayMonth = (at: number) => `${ordinal(new Date(at).getUTCDate())} ${MONTH_NAMES[new Date(at).getUTCMonth()]}`;
/** "12th – 13th January 2027", with the month and year said once when they are shared. */
function dateRange(from: number, to: number): string {
  const [a, b] = [new Date(from), new Date(to)];
  const end = `${dayMonth(to)} ${b.getUTCFullYear()}`;
  if (from === to) return end;
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${dayMonth(from)} ${a.getUTCFullYear()} – ${end}`;
  return `${a.getUTCMonth() === b.getUTCMonth() ? ordinal(a.getUTCDate()) : dayMonth(from)} – ${end}`;
}
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Minutes between landing and the next take-off; both are that airport's own time. */
const waitOf = (a: Segment, b: Segment) => (b.date - a.arriveDate) / 60_000 + b.leave - a.arrive;

type Pax = "ADT" | "CHD" | "INF";
interface Price { pax: Pax | null; people: number; each: boolean; total: boolean; whole: boolean; sign: string; amount: number; bag: string | null }

const PRICE_WORDS = /\b(?:grand|total|payable|price|fare|amount|cost|with|for|plus|and|baggage|luggage|bags?|is|per|each|pax|passenger|person)\b/gi;
const PAX = "(?:adults?|adt|child(?:ren)?|chd|cnn|infants?|inf)";
const PAX_WORD = new RegExp(`\\b${PAX}\\b`, "gi");
const paxOf = (word: string): Pax => (/^a/i.test(word) ? "ADT" : /^c/i.test(word) ? "CHD" : "INF");

/** "payable 1,095,875..........1pc" or "Adult (ADT) 2PC 2,933,688"; null when the line says anything else too. */
function price(line: string): Price | null {
  const bare = line.replace(/[*_~|]/g, " ");
  const amount = bare.match(/(₦|\$|£|€|\b(?:NGN|USD|GBP|EUR|N)\s?)?\s*(\d{1,3}(?:,\d{3})+|\d{4,9})(\.\d{2})?(?![\d,])/i);
  if (!amount) return null;
  const rest = bare.replace(amount[0], " ");
  const types = new Set((rest.match(PAX_WORD) ?? []).map(paxOf));
  if (types.size > 1) return null;
  const pax = [...types][0] ?? null;
  const people = pax ? rest.match(new RegExp(`\\b(\\d{1,2})\\s*x?\\s*${PAX}\\b|\\b${PAX}\\b[)\\s]*x\\s*(\\d{1,2})\\b`, "i")) : null;
  const named = rest.replace(people?.[0] ?? "", " ").replace(PAX_WORD, " ");
  const bag = named.match(/(\d{1,2})\s*(?:pcs?|pieces?)\b/i);
  const kilos = named.match(/(\d{2})\s*kgs?\b/i);
  const left = named.replace(bag?.[0] ?? "", " ").replace(kilos?.[0] ?? "", " ").replace(PRICE_WORDS, " ").replace(/\b(?:naira|NGN)\b/gi, " ");
  if (/[a-z\d]/i.test(left)) return null;
  if (!amount[1] && !pax && !bag && !kilos && !/\b(?:total|payable|price|fare|amount|cost|naira|NGN)\b/i.test(rest)) return null;
  const sign = (amount[1] ?? "").trim().toUpperCase();
  return {
    pax,
    people: Number(people?.[1] ?? people?.[2] ?? 1),
    each: /\b(?:each|per)\b/i.test(rest),
    total: !pax && /\b(?:total|payable)\b/i.test(rest),
    whole: /\btotal\b/i.test(rest),
    sign: ({ USD: "$", GBP: "£", EUR: "€", $: "$", "£": "£", "€": "€" } as Record<string, string>)[sign] ?? "₦",
    amount: Number(amount[2].replace(/,/g, "") + (amount[3] ?? "")),
    // "1pc 23kg" is one bag of 23kg; "30kg" alone is the whole allowance.
    bag: bag ? `${Number(bag[1])}PC${kilos ? ` (${kilos[1]}kg)` : ""}` : kilos ? `${kilos[1]}kg` : null,
  };
}

/** Every price on a line: one, or "adult 900,000 2pc, child 700,000 2pc". Empty unless all of it was read. */
function pricesOn(line: string): Price[] {
  const one = price(line);
  if (one) return [one];
  const parts = line
    .split(new RegExp(`[;&+]|,(?!\\d{3}(?!\\d))|\\band\\b|(?=\\b(?:\\d{1,2}\\s*x?\\s*)?${PAX}\\b)|(?=\\btotal\\b)`, "i"))
    .filter((part) => /[a-z\d]/i.test(part));
  const read = parts.map(price);
  return read.length > 1 && read.every((p) => p?.pax || p?.total) ? (read as Price[]) : [];
}

const money = (sign: string, amount: number) =>
  `${sign}${amount.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
const PAX_NAMES: Record<Pax, [string, string]> = { ADT: ["Adult", "Adults"], CHD: ["Child", "Children"], INF: ["Infant", "Infants"] };

/**
 * The payment part, and the grand total when it is certain: written by staff,
 * or added up when it is clear how many people each amount covers.
 */
function payment(prices: Price[], seats: number): { block: string; total: string | null; warning: string | null } {
  const typed = prices.filter((p) => p.pax);
  const totals = prices.filter((p) => p.total);
  const written = typed.length && totals.length === 1 ? totals[0] : null;
  const rows = prices.filter((p) => p !== written);
  const show = (cells: (string | null)[]) => cells.filter(Boolean).join(" | ");

  if (!typed.length) {
    const only = rows.length === 1 ? rows[0] : null;
    if (!only) return { block: `*PAYMENT OPTIONS*\n\n${rows.map((p, i) => show([`Option ${i + 1}`, p.bag, money(p.sign, p.amount)])).join("\n")}`, total: null, warning: null };
    // For several people a bare amount may be for one of them.
    const total = !only.each && (seats === 1 || only.whole) ? money(only.sign, only.amount) : null;
    return { block: `*PAYMENT BREAKDOWN*\n\n${only.bag ? `Baggage: ${only.bag}\n` : ""}Amount: ${money(only.sign, only.amount)}${only.each ? " each" : ""}`, total, warning: null };
  }

  const seated = typed.filter((p) => p.pax !== "INF").reduce((n, p) => n + p.people, 0);
  const clear =
    rows.length === typed.length &&
    new Set(typed.map((p) => p.pax)).size === typed.length &&
    new Set(typed.map((p) => p.sign)).size === 1 &&
    seats <= seated &&
    typed.every((p) => p.people === 1 || p.each);
  const sum = clear ? Math.round(typed.reduce((n, p) => n + p.amount * p.people, 0) * 100) / 100 : null;
  const total = written ? money(written.sign, written.amount) : sum !== null ? money(typed[0].sign, sum) : null;
  const lines = rows.map((p) =>
    show([p.pax ? `${p.people > 1 ? `${p.people} ` : ""}${PAX_NAMES[p.pax][p.people > 1 ? 1 : 0]} (${p.pax})` : "Other", p.bag, `${money(p.sign, p.amount)}${p.each ? " each" : ""}`])
  );
  if (total) lines.push(`*TOTAL | ${total}*`);
  const differs = written && sum !== null && (written.sign !== typed[0].sign || Math.abs(written.amount - sum) >= 0.01);
  return {
    block: `*PASSENGER & PAYMENT BREAKDOWN*\n\n${lines.join("\n")}`,
    total,
    warning: differs ? `Please check the total: the amounts above add up to ${money(typed[0].sign, sum!)}.` : null,
  };
}

/** The partner posts' lettering: *headings* in bold letters, the rest slanted. */
const styled = (block: string) => block.replace(/\*([^*\n]+)\*|[^*]+/g, (part, title?: string) => (title ? heading(title) : slanted(part)));

const place = (code: string) => (city(code) === code ? code : `${city(code)} (${code})`);

/** firstDay: the journey's own date, so a time on any other day shows its date. */
function flight(s: Segment, n: number, firstDay: number, mixed: boolean): string {
  const on = (at: number) => (at === firstDay ? "" : ` (${dayMonth(at)})`);
  const lines = [
    `*Flight ${n}: ${s.airline}${s.number}${mixed ? ` (${AIRLINES[s.airline] ?? s.airline})` : ""}*`,
    `- ${place(s.from)} – ${place(s.to)}`,
    `- Departure: ${clock(s.leave)}${on(s.date)}`,
    `- Arrival: ${clock(s.arrive)}${on(s.arriveDate)}`,
  ];
  if (s.cabin) lines.push(`- Class: ${s.cabin.replace(" Class", "")}`);
  if (["HL", "LL", "PB", "PC"].includes(s.status)) lines.push("- Status: on the waiting list");
  else if (["UN", "UC", "NO", "HX", "US", "UU"].includes(s.status)) lines.push("- Status: not confirmed by the airline");
  return lines.join("\n");
}

const cleanLine = (line: string) => line.replace(/[\u00a0\u2000-\u200f\u202a-\u202f\u2066-\u2069]/g, " ").replace(/^[\s*_~>]+|[\s*_~]+$/g, "");
const pricesIn = (text: string) => text.split(/\r?\n/).flatMap((line) => pricesOn(cleanLine(line)));

/**
 * The passenger's version, or null when there is no flight line in the text.
 * typedPrices: written with the command; they replace the ones in the text.
 */
export function decodeItinerary(text: string, now = Date.now(), typedPrices: Price[] = []): string | null {
  const lagos = now + 60 * 60_000;
  const today = lagos - (lagos % DAY);
  const flights: Segment[] = [];
  const prices: Price[] = [];
  const others: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = cleanLine(line);
    if (!clean) continue;
    const s = segment(clean, today);
    const cost = s ? [] : pricesOn(clean);
    if (s) flights.push(s);
    else if (cost.length) prices.push(...cost);
    else others.push(clean);
  }
  if (!flights.length) return null;
  if (typedPrices.length) prices.splice(0, prices.length, ...typedPrices);

  // Flights that connect within a day are one journey.
  const journeys: Segment[][] = [];
  flights.forEach((s, i) => {
    const last = flights[i - 1];
    const wait = last && last.to === s.from ? waitOf(last, s) : -1;
    if (wait >= 0 && wait < 24 * 60) journeys[journeys.length - 1].push(s);
    else journeys.push([s]);
  });
  const ends = (j: Segment[]) => [j[0].from, j[j.length - 1].to];
  const isReturn = journeys.length === 2 && ends(journeys[0])[0] === ends(journeys[1])[1] && ends(journeys[0])[1] === ends(journeys[1])[0];

  const airlines = [...new Set(flights.map((s) => s.airline))];
  const name = airlines.map((code) => (AIRLINES[code] ?? code).toUpperCase()).join(" & ");
  const upper = (code: string) => place(code).toUpperCase();
  const route = journeys.reduce((path, j, n) => {
    const [from, to] = ends(j);
    if (n && ends(journeys[n - 1])[1] === from) return `${path} – ${upper(to)}`;
    return `${path}${n ? " / " : ""}${upper(from)} – ${upper(to)}`;
  }, "");
  const seats = Math.max(...flights.map((s) => s.seats));
  const pay = prices.length ? payment(prices, seats) : null;

  const blocks = [`*${name} – ${pay ? "FLIGHT QUOTATION" : "FLIGHT DETAILS"}*`, `*ROUTE:* ${route}`];
  if (seats > 1 && !prices.some((p) => p.pax)) blocks.push(`*PASSENGERS:* ${seats}`);
  if (pay) blocks.push(pay.block);
  journeys.forEach((j, n) => {
    const [from, to] = ends(j);
    const title = journeys.length === 1 ? "FLIGHT" : isReturn ? (n ? "RETURN FLIGHT" : "OUTBOUND FLIGHT") : `TRIP ${n + 1}: ${city(from).toUpperCase()} – ${city(to).toUpperCase()}`;
    blocks.push(`*${title}*\n*${dateRange(j[0].date, Math.max(j[0].date, j[j.length - 1].arriveDate))}*`);
    j.forEach((s, i) => {
      if (i) {
        const wait = waitOf(j[i - 1], s);
        const parts = [wait >= 60 ? count(Math.floor(wait / 60), "hour") : "", wait % 60 ? count(wait % 60, "minute") : ""].filter(Boolean);
        blocks.push(`*${city(s.from).toUpperCase()} LAYOVER: ${(parts.join(" ") || "0 minutes").toUpperCase()}*`);
      }
      blocks.push(flight(s, i + 1, j[0].date, airlines.length > 1));
    });
  });
  const out = blocks.map(styled);
  // Staff's own words keep their letters: they may hold a link or a number to copy.
  if (others.length) out.push(others.join("\n"));
  if (pay?.total) out.push(styled(`*GRAND TOTAL PAYABLE: ${pay.total}*`));
  if (pay?.warning) out.push(pay.warning);
  return out.join("\n\n");
}

/** An amount typed with the command that couldn't be read: the price in the message must not go out in its place. */
const PRICE_HELP = "I couldn't read the price you typed.\n\nPlease write it like this:\n\nx decode payable 1,200,000 1pc\n\nOr for each passenger:\n\nx decode adult 2,933,688 2pc, child 2,716,875 2pc, infant 574,403 1pc";
const unreadPrice = (own: string) =>
  own.split(/\r?\n/).map(cleanLine).some((line) => /\d{1,3}(?:,\d{3})+|\d{5,}|\d\s*[km]\b/i.test(line) && !pricesOn(line).length);

/** The answer to "x decode", from the message it replies to or the lines after it. */
export function decodeReply(text: string, quoted: string, now = Date.now()): string {
  const own = text.replace(COMMAND, "");
  const tagged = decodeItinerary(quoted, now, pricesIn(own));
  if (tagged && unreadPrice(own)) return PRICE_HELP;
  return (
    tagged ??
    decodeItinerary(own, now) ??
    "I couldn't find flight lines there.\n\nReply *x decode* to the message with the flight lines typed out, for example:\n\n1. AT 586 S 29DEC ABVCMN HS1 0650 1045\n\nYou can also reply to a picture of the flight lines."
  );
}

/** Flight lines copied off a picture by the site. */
export interface PictureLines { flightRows: number; flights: string[]; prices: string[] }

/** Whether the words alone hold the flight lines, so a picture needn't be read. */
export const hasFlightLines = (...texts: string[]) => texts.some((t) => decodeItinerary(t.replace(COMMAND, "")) !== null);

/**
 * The answer to "x decode" on a picture. The price comes from the command,
 * else from the picture's caption, else from the picture. Nothing is sent when
 * even one flight on it wasn't read: a missing flight is worse than no answer.
 */
export function decodePicture(read: PictureLines, text: string, caption: string, now = Date.now()): string {
  if (!read.flights.length && !read.flightRows) {
    return "I couldn't find flight lines in that picture.\n\nIt must show lines like this:\n\n1. AT 586 S 29DEC ABVCMN HS1 0650 1045";
  }
  const today = now + 60 * 60_000 - ((now + 60 * 60_000) % DAY);
  const all = read.flights.every((line) => segment(cleanLine(line), today)) && read.flights.length === read.flightRows;
  if (unreadPrice(text.replace(COMMAND, ""))) return PRICE_HELP;
  const typed = [text.replace(COMMAND, ""), caption.replace(COMMAND, "")].map(pricesIn).find((p) => p.length);
  const decoded = all ? decodeItinerary(read.flights.join("\n"), now, typed ?? pricesIn(read.prices.join("\n"))) : null;
  if (!decoded) return "I couldn't read every flight in that picture clearly.\n\nPlease send a clearer picture, or type the flight lines and reply *x decode* to them.";
  return `${decoded}\n\nRead from a picture. Please check the dates, times and price.`;
}

export async function fetchPictureLines(baseUrl: string, image: string): Promise<PictureLines> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) throw new Error("CONNECTOR_SERVICE_API_KEY is not set on this service");
  const res = await fetch(`${baseUrl}/api/assistant/booking-desk/flight-lines`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-api-key": key },
    body: JSON.stringify({ image }),
    signal: AbortSignal.timeout(65_000),
  });
  const body = (await res.json().catch(() => null)) as (PictureLines & { error?: string }) | null;
  if (!res.ok || !Array.isArray(body?.flights)) throw new Error(`Flight lines: ${body?.error || `HTTP ${res.status}`}`);
  return body;
}
