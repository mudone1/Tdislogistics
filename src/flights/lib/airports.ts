// Airports the flight search offers in its pickers. Codes match the alias table the
// TDIS Corporate Website's bot uses (@shared/parser/aliases), so a search
// here reaches the connector service with exactly the codes it expects.
export interface Airport {
  code: string;
  city: string;
  name: string;
  country: "NG" | "GH";
}

export const AIRPORTS: Airport[] = [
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
  ["ACC", "Accra", "Kotoka Intl"],
].map(([code, city, name]) => ({ code, city, name, country: code === "ACC" ? "GH" : "NG" }) as Airport);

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

// Same rule the bot uses (looksInternational in ConversationOrchestrator.ts):
// a route is international if either end is outside Nigeria.
export function isInternationalRoute(origin: string, destination: string): boolean {
  return airport(origin)?.country !== "NG" || airport(destination)?.country !== "NG";
}

export const POPULAR_AIRPORTS = ["LOS", "ABV", "PHC", "KAN", "ENU", "QOW"];
