import { replyText } from "./monitoring";
// A self-contained, temporary "Help Center" mini-menu triggered by
// /inst (also /instr, /instruction) — deliberately lives entirely OUTSIDE
// the real assistant/orchestrator and its ConversationSlots. Per-chat state
// here is just "which help page is showing", never touched by, and never
// touching, the real booking/search state ChatMemoryRepository owns
// server-side. That separation is what makes the hard requirement here
// possible: the moment a message stops looking like Help Center navigation
// (anything other than a bare 0/#/valid-menu-digit while a menu is
// showing), this module drops its own state and gets out of the way
// entirely — the message goes to the normal assistant call completely
// unmodified, so an active booking/flight-selection flow it's already
// running server-side is never at any risk of collision.
//
// In-memory Map<chatId, HelpPage>, same pattern as lastImageCache.ts — this
// is a single long-running process (not serverless), so no persistence
// layer is needed; a service restart just means a live help browsing
// session resets, which is harmless (the user re-sends /inst).

type HelpPage =
  | "MAIN"
  | "BALANCE"
  | "BOOKING"
  | "BOOKING_SINGLE_ADULT"
  | "BOOKING_MULTI_ADULT"
  | "BOOKING_ADULT_CHILD"
  | "BOOKING_ADULT_INFANT"
  | "BOOKING_MULTI_PASSENGER"
  | "QUOTE_SEARCH"
  | "SALES_REPORTS";

const sessions = new Map<string, HelpPage>();

// Live-verified (2026-08-11): a real user tried "/instructions" (plural)
// in addition to the spec's own "/inst"/"/instr"/"/instruction" — added
// here since it's an obvious, natural variant to type.
const START_COMMAND = /^\/(inst|instr|instructions?)$/i;

// Page wording is an editable reply template (dashboard Settings); the
// default text of every page lives in src/modules/whatsapp-ops/templates/catalog.ts.
const PAGE_TEMPLATE: Record<HelpPage, string> = {
  MAIN: "help.main",
  BALANCE: "help.balance",
  BOOKING: "help.booking",
  BOOKING_SINGLE_ADULT: "help.booking_single_adult",
  BOOKING_MULTI_ADULT: "help.booking_multi_adult",
  BOOKING_ADULT_CHILD: "help.booking_adult_child",
  BOOKING_ADULT_INFANT: "help.booking_adult_infant",
  BOOKING_MULTI_PASSENGER: "help.booking_multi_passenger",
  QUOTE_SEARCH: "help.quote_search",
  SALES_REPORTS: "help.sales_reports",
};
const page = (p: HelpPage): string => replyText(PAGE_TEMPLATE[p]);

// Menu digit -> next page, per CURRENT page. Only pages that show a
// numbered menu appear here; leaf/instruction pages only accept 0/#.
const MENU_TRANSITIONS: Partial<Record<HelpPage, Record<string, HelpPage>>> = {
  MAIN: { "1": "BALANCE", "2": "BOOKING", "3": "QUOTE_SEARCH", "4": "SALES_REPORTS" },
  BOOKING: {
    "1": "BOOKING_SINGLE_ADULT",
    "2": "BOOKING_MULTI_ADULT",
    "3": "BOOKING_ADULT_CHILD",
    "4": "BOOKING_ADULT_INFANT",
    "5": "BOOKING_MULTI_PASSENGER",
  },
};

// Where "0" (go back) lands from each page — one level up, matching each
// page's own footer wording ("go back to the Help Center" from a top-level
// instruction page, just "go back" from a booking sub-page, which returns
// to the booking type menu rather than jumping all the way to MAIN).
const BACK_TARGET: Partial<Record<HelpPage, HelpPage>> = {
  BALANCE: "MAIN",
  BOOKING: "MAIN",
  QUOTE_SEARCH: "MAIN",
  SALES_REPORTS: "MAIN",
  BOOKING_SINGLE_ADULT: "BOOKING",
  BOOKING_MULTI_ADULT: "BOOKING",
  BOOKING_ADULT_CHILD: "BOOKING",
  BOOKING_ADULT_INFANT: "BOOKING",
  BOOKING_MULTI_PASSENGER: "BOOKING",
};

/** True if this message would start a fresh Help Center session. */
export function isHelpStartCommand(text: string): boolean {
  return START_COMMAND.test(text.trim());
}

/**
 * Single entry point, called BEFORE anything else touches the message.
 *
 * - Not currently in Help Center, and not /inst -> {handled:false}, caller
 *   proceeds with normal processing untouched.
 * - /inst (from any state, active or not) -> starts a FRESH session at
 *   MAIN, replacing whatever was there. Matches "only start again on an
 *   explicit /inst" — never auto-reopens on its own.
 * - Active session, message is 0 / # / a valid menu digit for the CURRENT
 *   page -> handled here, {handled:true, reply}.
 * - Active session, message is anything else (a real request) -> the
 *   defining behavior: state is cleared immediately and {handled:false}
 *   is returned so the caller forwards the ORIGINAL message to normal
 *   processing, same turn, no separate "you've left Help" detour message.
 */
export function handleHelpCenterMessage(chatId: string, text: string): { handled: boolean; reply?: string } {
  const trimmed = text.trim();

  if (isHelpStartCommand(trimmed)) {
    sessions.set(chatId, "MAIN");
    return { handled: true, reply: page("MAIN") };
  }

  const current = sessions.get(chatId);
  if (!current) return { handled: false };

  if (trimmed === "#") {
    sessions.delete(chatId);
    return { handled: true, reply: replyText("help.closed") };
  }

  if (trimmed === "0") {
    const target = BACK_TARGET[current];
    if (target) {
      sessions.set(chatId, target);
      return { handled: true, reply: page(target) };
    }
    // Already at MAIN — "0" has nowhere to go; treat as a no-op re-show
    // rather than falling through (still clearly Help Center navigation).
    return { handled: true, reply: page("MAIN") };
  }

  const transitions = MENU_TRANSITIONS[current];
  if (transitions && trimmed in transitions) {
    const target = transitions[trimmed];
    sessions.set(chatId, target);
    return { handled: true, reply: page(target) };
  }

  // A bare digit that's out of range for this page's menu is still
  // clearly an attempt at Help Center navigation (not a real bot
  // request) — reprompt instead of silently falling through.
  if (transitions && /^\d+$/.test(trimmed)) {
    return { handled: true, reply: replyText("help.invalid_option", { page: page(current) }) };
  }

  // Anything else: this is the exit hatch. A real bot request (a booking,
  // a balance check, a flight-selection number during an active search,
  // etc.) — drop Help Center state completely and let it through.
  sessions.delete(chatId);
  return { handled: false };
}
