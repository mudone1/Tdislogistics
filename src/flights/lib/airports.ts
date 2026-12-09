// Airports the flight search offers in its pickers. Codes match the alias table the
// TDIS Corporate Website's bot uses (@/modules/travel-assistant/parser/aliases),
// so a search here reaches the connector service with exactly the codes it
// expects. International cities are the ones the bot already searches (on
// Google Flights, through the connector).
export interface Airport {
  code: string;
  city: string;
  name: string;
  /** ISO country code. */
  country: string;
}

const NG: [string, string, string][] = [
  ["LOS", "Lagos", "Murtala Muhammed Intl"],
  ["ABV", "Abuja", "Nnamdi Azikiwe Intl"],
  ["PHC", "Port Harcourt", "Port Harcourt Intl"],
  ["KAN", "Kano", "Mallam Aminu Kano Intl"],
  ["ENU", "Enugu", "Akanu Ibiam Intl"],
  ["QOW", "Owerri", "Sam Mbakwe Airport"],
  ["BNI", "Benin", "Benin Airport"],
  ["CBQ", "Calabar", "Margaret Ekpo Intl"],
  ["QUO", "Uyo", "Victor Attah Intl"],
  ["KAD", "Kaduna", "Kaduna Airport"],
  ["JOS", "Jos", "Yakubu Gowon Airport"],
  ["ILR", "Ilorin", "Ilorin Intl"],
  ["YOL", "Yola", "Yola Airport"],
  ["MIU", "Maiduguri", "Maiduguri Intl"],
  ["SKO", "Sokoto", "Sadiq Abubakar III Intl"],
  ["ABB", "Asaba", "Asaba Intl"],
  ["QRW", "Warri", "Osubi Airport"],
  ["AKR", "Akure", "Akure Airport"],
  ["GMO", "Gombe", "Gombe Lawanti Intl"],
  ["BCU", "Bauchi", "Sir Abubakar Tafawa Balewa"],
  ["IBA", "Ibadan", "Ibadan Airport"],
];

const INTERNATIONAL: [string, string, string, string][] = [
  ["ACC", "Accra", "Kotoka Intl", "GH"],
  ["LON", "London", "All London airports", "GB"],
  ["LHR", "London Heathrow", "Heathrow", "GB"],
  ["LGW", "London Gatwick", "Gatwick", "GB"],
  ["MAN", "Manchester", "Manchester", "GB"],
  ["BHX", "Birmingham", "Birmingham", "GB"],
  ["DXB", "Dubai", "Dubai Intl", "AE"],
  ["SHJ", "Sharjah", "Sharjah Intl", "AE"],
  ["AUH", "Abu Dhabi", "Zayed Intl", "AE"],
  ["DOH", "Doha", "Hamad Intl", "QA"],
  ["JED", "Jeddah", "King Abdulaziz Intl", "SA"],
  ["MED", "Medina", "Prince Mohammad bin Abdulaziz", "SA"],
  ["RUH", "Riyadh", "King Khalid Intl", "SA"],
  ["IST", "Istanbul", "Istanbul Airport", "TR"],
  ["CAI", "Cairo", "Cairo Intl", "EG"],
  ["ADD", "Addis Ababa", "Bole Intl", "ET"],
  ["NBO", "Nairobi", "Jomo Kenyatta Intl", "KE"],
  ["KGL", "Kigali", "Kigali Intl", "RW"],
  ["JNB", "Johannesburg", "O. R. Tambo Intl", "ZA"],
  ["CPT", "Cape Town", "Cape Town Intl", "ZA"],
  ["CMN", "Casablanca", "Mohammed V Intl", "MA"],
  ["DKR", "Dakar", "Blaise Diagne Intl", "SN"],
  ["ABJ", "Abidjan", "Félix-Houphouët-Boigny Intl", "CI"],
  ["BJL", "Banjul", "Banjul Intl", "GM"],
  ["FNA", "Freetown", "Lungi Intl", "SL"],
  ["ROB", "Monrovia", "Roberts Intl", "LR"],
  ["DLA", "Douala", "Douala Intl", "CM"],
  ["LFW", "Lomé", "Gnassingbé Eyadéma Intl", "TG"],
  ["COO", "Cotonou", "Cadjehoun", "BJ"],
  ["CDG", "Paris", "Charles de Gaulle", "FR"],
  ["AMS", "Amsterdam", "Schiphol", "NL"],
  ["FRA", "Frankfurt", "Frankfurt Airport", "DE"],
  ["JFK", "New York", "John F. Kennedy Intl", "US"],
  ["IAD", "Washington", "Dulles Intl", "US"],
  ["IAH", "Houston", "George Bush Intercontinental", "US"],
  ["ATL", "Atlanta", "Hartsfield-Jackson", "US"],
  ["YYZ", "Toronto", "Pearson Intl", "CA"],
  ["BOM", "Mumbai", "Chhatrapati Shivaji Maharaj Intl", "IN"],
  ["DEL", "Delhi", "Indira Gandhi Intl", "IN"],
  ["PEK", "Beijing", "Beijing Capital Intl", "CN"],
  ["CAN", "Guangzhou", "Baiyun Intl", "CN"],
  ["KUL", "Kuala Lumpur", "Kuala Lumpur Intl", "MY"],
];

export const AIRPORTS: Airport[] = [
  ...NG.map(([code, city, name]) => ({ code, city, name, country: "NG" })),
  ...INTERNATIONAL.map(([code, city, name, country]) => ({ code, city, name, country })),
];

const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]));

export function airport(code: string | null | undefined): Airport | null {
  return code ? BY_CODE.get(code.toUpperCase()) ?? null : null;
}

export function isKnownAirport(code: string | null | undefined): boolean {
  return airport(code) != null;
}

export function cityOf(code: string): string {
  return airport(code)?.city ?? code;
}

// Same rule the bot uses (looksInternational in search/quoteSearch.ts): a route
// is international if either end is outside Nigeria. lib.test.ts checks that
// every Nigerian airport here is on the bot's domestic list.
export function isInternationalRoute(origin: string, destination: string): boolean {
  return airport(origin)?.country !== "NG" || airport(destination)?.country !== "NG";
}

export const POPULAR_AIRPORTS = ["LOS", "ABV", "PHC", "KAN", "ENU", "QOW"];
export const POPULAR_INTERNATIONAL = ["LON", "DXB", "ACC", "JFK", "IST", "DOH"];
