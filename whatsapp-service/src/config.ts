import "dotenv/config";

export const MAIN_APP_URL = (process.env.MAIN_APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const PORT = Number(process.env.PORT) || 4200;
export const BOT_MENTION_TRIGGER = (process.env.BOT_MENTION_TRIGGER || "@tdisbot").toLowerCase();

// BOT_MODE=search-only turns this WhatsApp number into a flight-search-only
// bot (see searchOnly.ts). Unset = the full assistant, unchanged.
export const SEARCH_ONLY_MODE = (process.env.BOT_MODE || "").trim().toLowerCase() === "search-only";
