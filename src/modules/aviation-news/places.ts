// Places the news video can draw. Cities on the Nigeria map with their real
// coordinates, and airport or city codes for international routes. A place is
// drawn only when the paper's own words name it (`match`).

export interface City {
  name: string;
  lat: number;
  lon: number;
  match: RegExp;
}

const c = (name: string, lat: number, lon: number, also = ""): City => ({ name, lat, lon, match: new RegExp(`\\b(?:${name}${also ? `|${also}` : ""})\\b`, "i") });

export const CITIES: City[] = [
  c("Lagos", 6.5244, 3.3792, "Murtala Muhammed"),
  c("Abuja", 9.0765, 7.3986, "Nnamdi Azikiwe"),
  c("Port Harcourt", 4.8156, 7.0498, "Omagwa"),
  c("Kano", 12.0022, 8.592),
  c("Enugu", 6.4584, 7.5464),
  c("Owerri", 5.4836, 7.0333),
  c("Asaba", 6.198, 6.7319),
  c("Benin City", 6.335, 5.6037, "Benin Airport"),
  c("Akure", 7.2571, 5.2058),
  c("Ibadan", 7.3775, 3.947),
  c("Ilorin", 8.4966, 4.5421),
  c("Kaduna", 10.5105, 7.4165),
  c("Katsina", 12.9908, 7.6018),
  c("Sokoto", 13.0059, 5.2476),
  c("Maiduguri", 11.8333, 13.15),
  c("Yola", 9.2035, 12.4954),
  c("Jos", 9.8965, 8.8583),
  c("Bauchi", 10.3158, 9.8442),
  c("Gombe", 10.2897, 11.1673),
  c("Jalingo", 8.8937, 11.3596),
  c("Uyo", 5.0377, 7.9128),
  c("Calabar", 4.9757, 8.3417),
  c("Warri", 5.5167, 5.75, "Osubi"),
  c("Awka", 6.2107, 7.0719, "Umueri"),
  c("Yenagoa", 4.9247, 6.2642),
  c("Birnin Kebbi", 12.4539, 4.1975),
  c("Dutse", 11.7562, 9.339),
  c("Gusau", 12.1704, 6.6641),
  c("Minna", 9.6139, 6.5569),
  c("Makurdi", 7.7322, 8.5391),
  c("Abeokuta", 7.1475, 3.3619),
  c("Lafia", 8.4966, 8.5157),
  c("Zaria", 11.0855, 7.7199),
];

// City codes where a city has several airports, so no airport is guessed.
export const CODES: { name: string; code: string; match: RegExp }[] = (
  [
    ["Lagos", "LOS"], ["Abuja", "ABV"], ["Port Harcourt", "PHC"], ["Kano", "KAN"], ["Enugu", "ENU"],
    ["London", "LON", "Heathrow|Gatwick"], ["Manchester", "MAN"], ["Birmingham", "BHX"], ["Dublin", "DUB"], ["Paris", "PAR"], ["New York", "NYC"], ["Houston", "HOU"], ["Atlanta", "ATL"], ["Washington", "WAS"], ["Toronto", "YTO"],
    ["Dubai", "DXB"], ["Abu Dhabi", "AUH"], ["Doha", "DOH"], ["Istanbul", "IST"], ["Jeddah", "JED"], ["Riyadh", "RUH"], ["Medina", "MED", "Madinah"],
    ["Cairo", "CAI"], ["Accra", "ACC"], ["Lome", "LFW", "Lom\u00e9"], ["Cotonou", "COO"], ["Abidjan", "ABJ"], ["Dakar", "DKR"], ["Banjul", "BJL"], ["Freetown", "FNA"], ["Monrovia", "MLW", "Roberts"],
    ["Douala", "DLA"], ["Addis Ababa", "ADD"], ["Nairobi", "NBO"], ["Kigali", "KGL"], ["Johannesburg", "JNB"], ["Casablanca", "CMN"], ["Luanda", "LAD"], ["Libreville", "LBV"],
    ["Frankfurt", "FRA"], ["Amsterdam", "AMS"], ["Rome", "ROM"], ["Madrid", "MAD"], ["Mumbai", "BOM"], ["Delhi", "DEL", "New Delhi"], ["Guangzhou", "CAN"], ["Beijing", "BJS"], ["Antigua", "ANU"], ["Sao Paulo", "SAO", "S\u00e3o Paulo"],
  ] as [string, string, string?][]
).map(([name, code, also]) => ({ name, code, match: new RegExp(`(?<![\\p{L}])(?:${name}${also ? `|${also}` : ""})(?![\\p{L}])`, "iu") }));
