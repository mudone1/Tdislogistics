import { airport } from "../../src/flights/lib/airports";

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
const longDate = (at: number) => new Date(at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(",", "");
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Minutes between landing and the next take-off; both are that airport's own time. */
const waitOf = (a: Segment, b: Segment) => (b.date - a.arriveDate) / 60_000 + b.leave - a.arrive;

const PRICE_WORDS = /\b(?:total|payable|price|fare|amount|cost|with|for|plus|and|baggage|luggage|bags?|is|per|pax|passenger|person)\b/gi;
/** "payable 1,095,875..........1pc" as a price; null when the line says anything else too. */
function price(line: string): string | null {
  const bare = line.replace(/[*_~]/g, " ");
  const amount = bare.match(/(₦|\$|£|€|\b(?:NGN|USD|GBP|EUR|N)\s?)?\s*(\d{1,3}(?:,\d{3})+|\d{4,9})(\.\d{2})?(?![\d,])/i);
  if (!amount) return null;
  const rest = bare.replace(amount[0], " ");
  const bag = rest.match(/(\d{1,2})\s*(?:pcs?|pieces?)\b/i);
  const kilos = rest.match(/(\d{2})\s*kgs?\b/i);
  const left = rest.replace(bag?.[0] ?? "", " ").replace(kilos?.[0] ?? "", " ").replace(PRICE_WORDS, " ").replace(/\b(?:naira|NGN)\b/gi, " ");
  if (/[a-z\d]/i.test(left)) return null;
  if (!amount[1] && !bag && !kilos && !/\b(?:total|payable|price|fare|amount|cost|naira|NGN)\b/i.test(rest)) return null;
  const sign = (amount[1] ?? "").trim().toUpperCase();
  const money = `${{ USD: "$", GBP: "£", EUR: "€", $: "$", "£": "£", "€": "€" }[sign] ?? "₦"}${Number(amount[2].replace(/,/g, "")).toLocaleString("en-US")}${amount[3] ?? ""}`;
  // "1pc 23kg" is one bag of 23kg; "30kg" alone is the whole allowance.
  const luggage = bag ? `${count(Number(bag[1]), "checked bag")}${kilos ? ` (${kilos[1]}kg)` : ""}` : kilos ? `${kilos[1]}kg checked baggage` : null;
  return luggage ? `${money} with ${luggage}` : money;
}

function flight(s: Segment): string {
  const lines = [
    `*${city(s.from)} to ${city(s.to)}*`,
    `${AIRLINES[s.airline] ?? s.airline}, flight ${s.airline} ${s.number}`,
    `Date: ${longDate(s.date)}`,
    `Departs ${city(s.from)}: ${clock(s.leave)}`,
    `Arrives ${city(s.to)}: ${clock(s.arrive)}${s.arriveDate === s.date ? "" : ` on ${longDate(s.arriveDate)}`}`,
  ];
  if (s.cabin) lines.push(s.cabin);
  if (["HL", "LL", "PB", "PC"].includes(s.status)) lines.push("Status: on the waiting list");
  else if (["UN", "UC", "NO", "HX", "US", "UU"].includes(s.status)) lines.push("Status: not confirmed by the airline");
  return lines.join("\n");
}

const cleanLine = (line: string) => line.replace(/[\u00a0\u2000-\u200f\u202a-\u202f\u2066-\u2069]/g, " ").replace(/^[\s*_~>]+|[\s*_~]+$/g, "");
const pricesIn = (text: string) => text.split(/\r?\n/).map((line) => price(cleanLine(line))).filter((p): p is string => !!p);

/**
 * The passenger's version, or null when there is no flight line in the text.
 * typedPrices: written with the command; they replace the ones in the text.
 */
export function decodeItinerary(text: string, now = Date.now(), typedPrices: string[] = []): string | null {
  const lagos = now + 60 * 60_000;
  const today = lagos - (lagos % DAY);
  const flights: Segment[] = [];
  const prices: string[] = [];
  const others: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = cleanLine(line);
    if (!clean) continue;
    const s = segment(clean, today);
    const cost = s ? null : price(clean);
    if (s) flights.push(s);
    else if (cost) prices.push(cost);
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

  const blocks = ["*YOUR FLIGHT DETAILS*"];
  journeys.forEach((j, n) => {
    const [from, to] = ends(j);
    const stops = j.length === 1 ? "Direct flight" : `${count(j.length - 1, "stop")}: ${j.slice(1).map((s) => city(s.from)).join(", ")}`;
    const title = journeys.length === 1 ? "" : isReturn ? (n ? "RETURN: " : "GOING: ") : `TRIP ${n + 1}: `;
    blocks.push(`*${title}${city(from)} to ${city(to)}*\n${stops}`);
    j.forEach((s, i) => {
      if (i) {
        const wait = waitOf(j[i - 1], s);
        const parts = [wait >= 60 ? count(Math.floor(wait / 60), "hour") : "", wait % 60 ? count(wait % 60, "minute") : ""].filter(Boolean);
        blocks.push(`Waiting time in ${city(s.from)}: ${parts.join(" ") || "none"}`);
      }
      // The only flight of a journey already has its route in the title.
      blocks.push(j.length === 1 ? flight(s).split("\n").slice(1).join("\n") : `${i + 1}. ${flight(s)}`);
    });
  });
  const seats = Math.max(...flights.map((s) => s.seats));
  if (seats > 1) blocks.push(`Passengers: ${seats}`);
  if (prices.length === 1) blocks.push(`*PRICE*\n${prices[0]}`);
  else if (prices.length) blocks.push(`*PRICE OPTIONS*\n${prices.map((p, i) => `${i + 1}. ${p}`).join("\n")}`);
  if (others.length) blocks.push(others.join("\n"));
  blocks.push("All times are local time in each city.");
  return blocks.join("\n\n");
}

/** The answer to "x decode", from the message it replies to or the lines after it. */
export function decodeReply(text: string, quoted: string, now = Date.now()): string {
  const own = text.replace(COMMAND, "");
  return (
    decodeItinerary(quoted, now, pricesIn(own)) ??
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
