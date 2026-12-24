import { AIRPORT_NAMES_BY_LENGTH } from "./aliases";

// ANA and CHE both mean Anambra (TDIS, 2026-12-24). Both are also names
// ("Ana Bello", "Che Ngwa"), so in capitals they always count, and in any
// other case only as part of a route: next to another place, or after
// "from"/"to". The WhatsApp service uses this file too.

const WORD = "(?:ana|che)";
const PLACE = `(?:${AIRPORT_NAMES_BY_LENGTH.map((n) => n.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")).join("|")})`;
const JOIN = "[ \\t]*(?:\\bto\\b|[-–—/→>,])[ \\t]*";
// What may follow a place in a route: nothing, a number, a day or a month; never a surname.
const AFTER =
  "(?=[ \\t]*(?:$|[\\r\\n\\d,.;?!)*_]|(?:on|by|at|for|this|next|coming|today|tonight|tom|tmr|2m|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|return|round|one|and|pls|please|morning|afternoon|evening)[a-z]*\\b))";

// Old iPhones can't load look-behind patterns, so what comes before is kept in group 1.
const ROUTES = [
  new RegExp(`(\\b)${WORD}(?=${JOIN}${PLACE}\\b)`, "gi"), // "ana-abv", "che to lagos"
  new RegExp(`(\\b${PLACE}${JOIN})${WORD}\\b${AFTER}`, "gi"), // "abv-che", "lagos to ana 3 jan"
  new RegExp(`(\\b)${WORD}(?=[ \\t]+${PLACE}\\b${AFTER})`, "gi"), // "che abv 3 jan"
  new RegExp(`(\\b${PLACE}[ \\t]+)${WORD}\\b${AFTER}`, "gi"), // "abv che 3 jan"
  new RegExp(`(\\b(?:from|to)[ \\t]+)${WORD}\\b${AFTER}`, "gi"), // "going to che tomorrow"
];

/** The text with ANA and CHE written out as "anambra" wherever they mean the airport. */
export function spellOutAnambra(text: string): string {
  return ROUTES.reduce((t, re) => t.replace(re, "$1anambra"), text.replace(/\b(?:ANA|CHE)\b/g, "anambra"));
}
