import { resolveTemplate } from "../../whatsapp-ops/templates/catalog";
import { editedWording } from "../../whatsapp-ops/templates/server";
import { jsonCompletion, type ChatMessage } from "./llmClient";
import { SYSTEM_PROMPT } from "./systemPrompt";
import { STAFF_KNOWLEDGE } from "./staffProfiles";
import { ChatMemoryRepository } from "../storage/ChatMemoryRepository";
import { FlightSearchHistoryRepository } from "../storage/FlightSearchHistoryRepository";
import { NotificationRepository } from "../storage/NotificationRepository";
import {
  formatLeg,
  formatRouteHeader,
  requestedCabins,
  describeCabins,
  type CabinBucket,
} from "../formatting/formatFlightResults";
import { startBookOnHold } from "../booking/startBookOnHold";
import { ENUGU_SUPPORTED_TITLES } from "../booking/vars-platform/VarsBookOnHold";
import { handleQuery as handleSalesReportQuery } from "../orchestration/SalesReportAssistant";
import { triggerBalanceUpdate } from "../../../lib/balanceUpdateService";
import {
  splitPassengerName,
  extractLeadingTitle,
  guessGenderFromFirstName,
} from "../nameFormat";
import { EMAIL_RE, EMAIL_SEARCH_RE, findPhoneInText, normalizePhone } from "../contactFields";
import { parseFlightQuery } from "../parser/parseFlightQuery";
import { correctAirportsFromText } from "../parser/airportCheck";
import { cityOf } from "@/flights/lib/airports";
import { directBookingLinksBlock, airlinesServingRoute, DIRECT_LINK_AIRLINES, FLYBRO_AIRLINES, LINK_CHECK_AIRLINES } from "../search/directBookingLinks";
import { airlinesForChosen, airlinesToQuery, chosenWithoutFares, looksInternational, keepChosenAirlines, searchAllAirlines, callSearchWithRetry, type FailedAirline } from "../search/quoteSearch";
import { airlineChoice, airlinesNamedIn } from "@/flights/lib/airlines";
import { craneCabins, craneQuoteAirlines, craneQuoteText } from "./craneQuote";
import {
  AIRLINE_NAME_MATCHERS,
  BOOKABLE_AIRLINE_KEYS,
  AIRLINE_KEY_TO_DISPLAY_NAME,
  resolveNamedAirline,
} from "../core/airlines";
import { parseBookCommand, isBookCommand } from "../commands/parseBookCommand";
import {
  isSettingsCommand,
  handleSettingsCommand,
  tryResolvePendingAccountSelection,
} from "../commands/handleSettingsCommand";
import { BookingJobRepository } from "../storage/BookingJobRepository";
import { applyTimePreference, timePreferences, timeWindowLabel, type TimeOfDay } from "../search/timeOfDay";
import {
  emptyChatEntities,
  type AssistantTurn,
  type ChatEntities,
  type ConversationSlots,
  type FlightSearchResult,
  type FlightOption,
} from "../core/types";

const BASE_URL = process.env.CONNECTOR_SERVICE_URL;
const API_KEY = process.env.CONNECTOR_SERVICE_API_KEY;

export interface OrchestratorInput {
  sessionKey: string;
  displayName: string | null;
  isAuthenticated: boolean;
  message: string;
  // Search-only channel (e.g. a WhatsApp number set to BOT_MODE=search-only):
  // only flight searches are answered — no holds, balance syncs, sales
  // reports, settings or small talk.
  searchOnly?: boolean;
  // Round trip in two replies (WhatsApp bot): this call searches and quotes
  // the outbound only and returns `followUp`; the caller sends that reply,
  // then calls handleReturnLeg(followUp) for the return quote. Each
  // direction gets its own time limit and its own errors.
  splitRoundTrip?: boolean;
  // Epoch ms by which the airline searches must be done (the caller's own
  // time limit, less room for the reply); see searchAllAirlines.
  deadlineAt?: number;
  // "Q crane": the Crane agent portals only (craneQuote.ts).
  crane?: boolean;
}

// What the return-leg call needs (see splitRoundTrip).
export interface ReturnLegFollowUp {
  origin: string;
  destination: string;
  date: string;
  timeOfDay: TimeOfDay | null;
  airline: string | null;
  // The customer's words: cabin ("biz") and airline names are read from it.
  message: string;
  // "Q crane". waitingFor: this call is for that one airline, whose portal was
  // in use; label: the header's prefix ("Outbound — ") it was asked under.
  crane?: boolean;
  waitingFor?: string;
  label?: string;
}

export interface OrchestratorOutput {
  reply: string;
  followUp?: ReturnLegFollowUp;
  // "Q crane": airlines whose portal was in use, each to be asked again with handleReturnLeg.
  craneWaiting?: ReturnLegFollowUp[];
  outbound?: FlightSearchResult;
  return?: FlightSearchResult;
  result?: FlightSearchResult;
  // Set when a Book-on-Hold has just been started — the chat polls
  // GET /api/assistant/book-hold/[id] with this until the job is terminal.
  bookingJobId?: string;
  // Set when a "balance update" was just triggered — the caller polls
  // GET /api/assistant/balance-update/status?since=<this> until every
  // airline's balance has synced more recently than this instant, then
  // formats and sends the final figures itself (see whatsapp-service's
  // balanceUpdatePoll.ts for the reference implementation).
  balanceUpdateTriggeredAt?: string;
}

export const EMPTY_SLOTS: ConversationSlots = {
  origin: null,
  destination: null,
  date: null,
  returnDate: null,
  isRoundTrip: false,
  adults: null,
  children: null,
  infants: null,
  airline: null,
  cabinClass: null,
  passengerTitle: null,
  passengerFirstName: null,
  passengerLastName: null,
  passengerPhone: null,
  passengerEmail: null,
  passengerDateOfBirth: null,
  pendingDepartureTimeOptions: null,
  pendingReturnTimeOptions: null,
  selectedDepartureTime: null,
  selectedReturnTime: null,
  pendingTitleConfirmation: null,
  additionalPassengers: null,
  pendingAdditionalTitleConfirmations: null,
  pendingAdditionalDateOfBirthConfirmations: null,
};

// Same defaulting logic used by handleAssistantMessage below — exported so
// callers outside this module (e.g. the passport-OCR route) merge session
// slots the same way instead of a second copy that drifts.
export function loadSlots(session: { slots: unknown }): ConversationSlots {
  return { ...EMPTY_SLOTS, ...((session.slots as Partial<ConversationSlots>) ?? {}) };
}

const REQUIRED_SEARCH_SLOTS = ["origin", "destination", "date"] as const;

const SEARCH_INTENTS = new Set(["FLIGHT_SEARCH_ONE_WAY", "FLIGHT_SEARCH_ROUND_TRIP", "TICKET_AVAILABILITY"]);

const REFERENCE_ID_PATTERN = /^TDIS-\d{8}-\d{3}$/i;

// A deterministic command phrase, not a natural-language question —
// matched directly rather than routed through the LLM classifier, so it
// behaves identically every single time regardless of classification
// variance. Fires a real sync across every airline connector (not just a
// read of whatever's currently stored) — see lib/balanceUpdateService.
// Requires "update" alongside "bal"/"balance" — bare "balance" (e.g. "what's
// my balance") must NOT trigger a sync, per explicit product direction.
const BALANCE_UPDATE_PATTERN = /\bbal(?:ance)?\s*update\b/i;

// Deterministic "abandon this booking" command — matched directly (never
// through the LLM) so it behaves identically every time regardless of
// classification variance, same reasoning as BALANCE_UPDATE_PATTERN above.
// Clears every route/passenger slot so the next message starts a
// completely fresh booking, no leftover info carried over.
// "reset" alone must trigger this too, not just "reset booking" — confirmed
// live: a user typed bare "Reset" expecting it to clear stuck state, but it
// fell through to a generic conversational reply instead (the pattern
// required the "booking" suffix), leaving the actual stale slots untouched
// and the same error repeating on their very next message. "cancel" already
// had this same optional-suffix shape; "reset" now matches it.
// Widened (2026-08-14) to also match "abort"/"stop" per explicit product
// direction — cancel/reset/abort/stop are all treated as the same
// high-priority command. Checked BEFORE awaitingBookingFollowUp (below) so
// it always overrides an in-progress dialogue rather than being swallowed
// as "a reply to the pending question" — a user waiting on "which
// departure time?" who instead types "stop" must actually stop, not have
// the word matched against the departure-time options.
const CANCEL_RESET_PATTERN = /\b(?:close\s+session|cancel(?:\s+booking)?|start\s+over|reset(?:\s+booking)?|abort(?:\s+booking)?|stop(?:\s+booking)?)\b/i;

// Mirrors whatsapp-service/src/messageHandler.ts's looksLikeBookingRequest
// exactly (same trigger-verb list) — that copy runs client-side purely to
// fire an early "Copy" ack before the real assistant call even starts;
// this one is the deterministic override actually deciding routing below.
const BOOKING_VERB_PATTERN = /\b(book|hold|reserve)\b/i;

const SEARCH_ONLY_REPLY = 'I can only search flights here — send a route and a date, e.g. "Abuja to Lagos tomorrow".';

async function searchOnlyRefusal(sessionId: string, message: string, alreadyLogged = false): Promise<OrchestratorOutput> {
  if (!alreadyLogged) await ChatMemoryRepository.appendMessage(sessionId, "USER", message);
  await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", SEARCH_ONLY_REPLY);
  return { reply: SEARCH_ONLY_REPLY };
}

export async function handleAssistantMessage(input: OrchestratorInput): Promise<OrchestratorOutput> {
  const session = await ChatMemoryRepository.getOrCreateSession(
    input.sessionKey,
    input.displayName,
    input.isAuthenticated
  );

  // A bare reference ID is a lookup, not a new search — short-circuit
  // before intent detection/LLM entirely.
  const trimmed = input.message.trim();
  if (REFERENCE_ID_PATTERN.test(trimmed)) {
    const record = await FlightSearchHistoryRepository.getByReferenceId(trimmed);
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    if (!record) {
      const reply = `I couldn't find a search with reference ${trimmed.toUpperCase()} — double-check the ID?`;
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply };
    }
    const result = record.resultsJson as unknown as FlightSearchResult;
    const reply =
      `${record.referenceId} — ${formatRouteHeader(record.origin, record.destination, record.date)}\n${formatLeg(result, { stopCity: looksInternational(record.origin, record.destination) ? cityOf : undefined })}`;
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply, result };
  }

  const searchOnly = input.searchOnly === true;
  if (searchOnly && (BALANCE_UPDATE_PATTERN.test(trimmed) || isBookCommand(trimmed) || isSettingsCommand(trimmed))) {
    return searchOnlyRefusal(session.id, input.message);
  }

  if (BALANCE_UPDATE_PATTERN.test(trimmed)) {
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    try {
      const { triggeredAt } = await triggerBalanceUpdate();
      const reply = "Copy";
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply, balanceUpdateTriggeredAt: triggeredAt };
    } catch (err) {
      console.error("[travel-assistant] balance update trigger failed:", err);
      const reason = err instanceof Error ? err.message : String(err);
      const reply = `I couldn't start that sync just now — mind trying again in a moment? Please tell Muhammed the reason for the error, and he'll fix it: "${reason}"`;
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply };
    }
  }

  const cancelResetMatch = CANCEL_RESET_PATTERN.test(trimmed);
  if (cancelResetMatch) {
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    const slots: ConversationSlots = loadSlots(session);
    resetBookingSlots(slots);
    await ChatMemoryRepository.updateSlots(session.id, slots);
    // Also drops any /settings account-selection in progress — a cancel is
    // a clean break from whatever the bot was doing, not just the booking
    // flow specifically.
    await ChatMemoryRepository.updatePendingAction(session.id, null);
    // Best-effort: a plain slots-reset alone has zero effect on a booking
    // already dispatched to connector-service — startBookOnHold fires-and-
    // forgets and handleBookOnHold clears slots immediately after, well
    // before a user could physically send a second "cancel" message, so by
    // then there's nothing left in slots to discard. The only thing left
    // to affect is the BookingJob row itself, still PENDING (including
    // merely QUEUED — see BookingJobRepository.findOpenBySessionKey) or
    // RUNNING in Postgres. Marking it CANCELLED here lets the worker pool
    // skip a still-queued job for free, and lets the automation notice and
    // stop at its next stage checkpoint if already running — see
    // BookingCancelledError. This can't undo a hold already placed on the
    // airline's own portal by the time that check runs — an inherent limit
    // of automating a 3rd-party site, not a shortcut — see
    // BookingJobRepository.recordCancelledButCompleted for that edge case.
    const openJobs = await BookingJobRepository.findOpenBySessionKey(input.sessionKey);
    await Promise.all(openJobs.map((j) => BookingJobRepository.markCancelled(j.id)));
    const reply =
      openJobs.length > 0
        ? "Session closed and cancelled — any booking in progress has been stopped. Ready for a fresh booking whenever you are."
        : "Session closed — cleared, ready for a fresh booking whenever you are.";
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }

  // Deterministic (zero-LLM) structured booking command — see
  // parseBookCommand.ts's own doc comment for the grammar. Checked before
  // any pending-state gate below so it always starts a fresh booking
  // attempt, never gets swallowed as a reply to something else in progress.
  if (isBookCommand(trimmed)) {
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    const parsed = parseBookCommand(input.message);
    if (!parsed.ok || !parsed.turn) {
      const reply = parsed.reply ?? "I couldn't process that /book command.";
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply };
    }
    const slots: ConversationSlots = loadSlots(session);
    // A /book command is fully self-describing — clear any stale
    // pending-state left over from an abandoned earlier flow first, so
    // nothing from a different, unrelated attempt bleeds into this one
    // (mirrors what a manual "cancel" immediately before the same message
    // would produce).
    resetBookingSlots(slots);
    return handleBookOnHold(session.id, input.sessionKey, slots, parsed.turn, input.message);
  }

  // Deterministic (zero-LLM) account-preference command — see
  // handleSettingsCommand.ts. Also checked here: a plain reply to a
  // pending /settings selection (a bare number or account label), which
  // looks like ordinary text and wouldn't otherwise be recognized before
  // falling through to intent detection.
  if (isSettingsCommand(trimmed)) {
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    const reply = await handleSettingsCommand(session.id, input.sessionKey, input.message);
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }
  const settingsSelectionReply = searchOnly ? null : await tryResolvePendingAccountSelection(
    session.id,
    input.sessionKey,
    session.pendingAction,
    input.message
  );
  if (settingsSelectionReply) {
    await ChatMemoryRepository.appendMessage(session.id, "USER", input.message);
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", settingsSelectionReply);
    return { reply: settingsSelectionReply };
  }

  // Search-only bot: every message is a fresh, self-contained search. A
  // WhatsApp group shares one session, so earlier chat (other people's
  // requests, a quote already sent for the same route) or leftover slots
  // (a return date, an airline) must not steer this one. Live bug
  // (2026-12-08): a repeat of an already-answered CAI-ABV request in the
  // group got a reply from chat memory and never searched.
  const priorMessages = searchOnly ? [] : await ChatMemoryRepository.getRecentMessages(session.id, 10);
  const slots: ConversationSlots = searchOnly ? { ...EMPTY_SLOTS } : loadSlots(session);

  // CORRECTED (2026-08-11, live): a booking already mid-flow and waiting
  // on one specific narrow answer (which departure time, which title,
  // a date of birth) used to still route through intent detection first —
  // meaning even a bare "1" in reply to "which departure time?" triggered
  // a full LLM call (the deterministic path can't classify a bare number
  // with no context of its own, and has no access to slots to know one's
  // even expected). Confirmed live: that call's accumulated system
  // prompt + staff knowledge + history + slots JSON hit Groq's per-model
  // token-per-minute cap on BOTH fallback models in a row, turning a
  // one-word reply into a hard failure. Since handleBookOnHold already
  // knows exactly what each of these pending states expects and asks
  // again if the reply doesn't resolve it, skip intent detection (and the
  // LLM) entirely whenever one is outstanding — this is unambiguously
  // still the same booking conversation, never a new intent.
  const awaitingBookingFollowUp =
    !searchOnly &&
    (!!slots.pendingTitleConfirmation ||
    !!(slots.pendingAdditionalTitleConfirmations && slots.pendingAdditionalTitleConfirmations.length > 0) ||
    !!(slots.pendingAdditionalDateOfBirthConfirmations && slots.pendingAdditionalDateOfBirthConfirmations.length > 0) ||
    !!(slots.pendingDepartureTimeOptions && !slots.selectedDepartureTime) ||
    !!(slots.isRoundTrip && slots.pendingReturnTimeOptions && !slots.selectedReturnTime));

  // Try the zero-LLM deterministic path first (booking/search only — see
  // its own doc comment for why). Falls through to the LLM for anything
  // it can't confidently classify: small talk, staff questions, sales
  // questions, and short contextual follow-ups mid-conversation.
  const turn = awaitingBookingFollowUp
    ? { intent: "BOOK_ON_HOLD" as const, entities: emptyChatEntities(), missingRequiredSlots: [], reply: "" }
    : tryDeterministicIntentDetection(input.message) ?? (await runIntentDetection(input.message, slots, priorMessages));

  await ChatMemoryRepository.appendMessage(session.id, "USER", input.message, turn.intent, turn.entities);

  // CORRECTED (2026-08-09, live): reproduced twice in a row — a message
  // that unambiguously satisfies systemPrompt.ts's own explicit BOOK_ON_HOLD
  // "CRITICAL RULE" (an explicit trigger verb like "book"/"hold"/"reserve"
  // PLUS passenger contact details) still came back classified as a plain
  // flight search, so the user got a fare quote instead of an actual hold
  // — "Book Lagos to Abuja on Thursday 07:00 on Enugu / Mr othniel meyimi
  // shafa / ... / shehuyusuf391@gmail.com / 08055188211" produced a quote,
  // not a booking. Whatsapp-service's messageHandler.ts already runs this
  // exact same check client-side (looksLikeBookingRequest) purely to fire
  // an early "Copy" ack — mirrored here server-side as a deterministic
  // override so the ACTUAL routing decision doesn't rest on the LLM's
  // classification alone, same "never trust the LLM alone for a field
  // this consequential" caution already applied to airline/cabinClass/
  // isRoundTrip. Only overrides away from a SEARCH-shaped intent (never
  // e.g. SALES_REPORT_QUERY) — a message can't accidentally get force-
  // routed into booking from an intent that was never in the running.
  // Widened (2026-08-10, live) the same way as tryDeterministicIntentDetection's
  // own gate — a message with BOTH an email AND a phone number is an
  // unambiguous booking even with no trigger verb at all (a plain search
  // never includes passenger contact details), kept here too as a
  // defense-in-depth fallback for whatever the deterministic path above
  // didn't already catch.
  const looksLikeBookingRequest =
    (BOOKING_VERB_PATTERN.test(input.message) && (EMAIL_SEARCH_RE.test(input.message) || findPhoneInText(input.message) !== null)) ||
    (EMAIL_SEARCH_RE.test(input.message) && findPhoneInText(input.message) !== null);
  // Search-only channel: anything that isn't a plain flight search (a hold,
  // sales report, small talk, ...) gets the fixed "search only" reply.
  if (
    searchOnly &&
    (!SEARCH_INTENTS.has(turn.intent) || turn.intent === "BOOK_ON_HOLD" || looksLikeBookingRequest)
  ) {
    return searchOnlyRefusal(session.id, input.message, true);
  }

  if (turn.intent === "BOOK_ON_HOLD" || (looksLikeBookingRequest && (SEARCH_INTENTS.has(turn.intent) || turn.intent === "UNKNOWN"))) {
    return handleBookOnHold(session.id, input.sessionKey, slots, turn, input.message);
  }

  if (turn.intent === "SALES_REPORT_QUERY") {
    let reply: string;
    try {
      reply = (await handleSalesReportQuery(input.message)).reply;
    } catch (err) {
      console.error("[travel-assistant] sales report query failed:", err);
      const reason = err instanceof Error ? err.message : String(err);
      // Same "surface the real reason" policy as the flight-search catch
      // below — these users are TDIS staff, not the public.
      reply = `I couldn't pull that up just now — mind trying again in a moment? Please tell Muhammed the reason for the error, and he'll fix it: "${reason}"`;
    }
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }

  if (!SEARCH_INTENTS.has(turn.intent)) {
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", turn.reply);
    return { reply: turn.reply };
  }

  mergeEntitiesIntoSlots(slots, turn, input.message);
  // Same reproduced-bug guard as mergeEntitiesIntoSlots' own returnDate
  // handling — the LLM's INTENT classification itself (not just entities)
  // can misclassify a plain one-way request as FLIGHT_SEARCH_ROUND_TRIP,
  // which used to set isRoundTrip unconditionally here, completely
  // bypassing the date-count/return-wording check. Confirmed live: a
  // one-way booking with a single date still got asked for a return date.
  if (
    turn.intent === "FLIGHT_SEARCH_ROUND_TRIP" &&
    (ROUND_TRIP_KEYWORD_PATTERN.test(input.message) || countDateExpressions(input.message) >= 2)
  ) {
    slots.isRoundTrip = true;
  }



  const required = [...REQUIRED_SEARCH_SLOTS, ...(slots.isRoundTrip ? (["returnDate"] as const) : [])];
  const missing = required.filter((key) => !slots[key as keyof ConversationSlots]);

  if (missing.length > 0) {
    // Reproduced bug: the LLM sometimes claims a search "couldn't find
    // any flights" or "couldn't reach any airline" even though no search
    // ran at all (confirmed via response time — under 2s, impossible for
    // a real Playwright search) because required slots are still missing.
    // Don't blindly trust it here — if the reply reads like a failure
    // claim rather than a clarifying question, replace it with a
    // deterministic one built from the actual missing slots.
    const reply = looksLikeFalseFailureClaim(turn.reply) ? buildClarifyingQuestion(missing) : turn.reply;
    await ChatMemoryRepository.updateSlots(session.id, slots);
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }


  // Round trip in two replies: the outbound is quoted here as a one-way
  // search; the return leg is described in followUp, quoted by a separate
  // call (handleReturnLeg) — whatever happens to the outbound.
  if (input.splitRoundTrip === true && slots.isRoundTrip && slots.returnDate) {
    const tod = slots.timeOfDay ?? timePreferences(input.message);
    const followUp: ReturnLegFollowUp = {
      origin: slots.destination!,
      destination: slots.origin!,
      date: slots.returnDate,
      timeOfDay: tod.return,
      airline: slots.airline,
      message: input.message,
      ...(input.crane ? { crane: true } : {}),
    };
    const outboundSlots: ConversationSlots = { ...slots, isRoundTrip: false, returnDate: null, timeOfDay: { outbound: tod.outbound, return: null } };
    const out = await (input.crane ? runCraneQuote : runFlightQuote)(session.id, outboundSlots, input.message, { legLabel: "Outbound — ", deadlineAt: input.deadlineAt });
    return { ...out, followUp };
  }
  return (input.crane && !slots.isRoundTrip ? runCraneQuote : runFlightQuote)(session.id, slots, input.message, { deadlineAt: input.deadlineAt });
}

// The return half of a split round trip: a one-way search of the return
// leg, quoted under "Return — ...". Same search, filters and format as any
// quote; its own errors never touch the outbound reply already sent.
export async function handleReturnLeg(
  input: { sessionKey: string; displayName: string | null; isAuthenticated: boolean; searchOnly?: boolean; deadlineAt?: number },
  followUp: ReturnLegFollowUp
): Promise<OrchestratorOutput> {
  const session = await ChatMemoryRepository.getOrCreateSession(input.sessionKey, input.displayName, input.isAuthenticated);
  const base: ConversationSlots = input.searchOnly ? { ...EMPTY_SLOTS } : loadSlots(session);
  const slots: ConversationSlots = {
    ...base,
    origin: followUp.origin,
    destination: followUp.destination,
    date: followUp.date,
    returnDate: null,
    isRoundTrip: false,
    airline: followUp.airline,
    timeOfDay: { outbound: followUp.timeOfDay, return: null },
  };
  if (followUp.crane) {
    return runCraneQuote(session.id, slots, followUp.message, { legLabel: followUp.waitingFor ? followUp.label : "Return — ", deadlineAt: input.deadlineAt, waitingFor: followUp.waitingFor });
  }
  return runFlightQuote(session.id, slots, followUp.message, { legLabel: "Return — ", deadlineAt: input.deadlineAt });
}

// A waiting airline's call waits this long for its portal, leaving about a minute to search it.
const CRANE_WAIT_MS = 90_000;

// "Q crane": one direction, from the Crane agent portals only.
async function runCraneQuote(
  sessionId: string,
  slots: ConversationSlots,
  message: string,
  opts: { legLabel?: string; deadlineAt?: number; waitingFor?: string } = {}
): Promise<OrchestratorOutput> {
  const [from, to, date] = [slots.origin!, slots.destination!, slots.date!];
  const inMessage = airlinesNamedIn(message);
  const airlines = craneQuoteAirlines(opts.waitingFor ? [opts.waitingFor] : inMessage.length > 0 ? inMessage : airlinesNamedIn(slots.airline));
  const pref = (slots.timeOfDay ?? timePreferences(message)).outbound;
  const startedAt = Date.now();
  const all = await searchAllAirlines(airlines, from, to, date, false, craneCabins(message), {
    deadlineAt: opts.deadlineAt,
    portal: opts.waitingFor ? { waitMs: CRANE_WAIT_MS } : {},
  });
  logSearchTiming("crane", airlines, startedAt, [all]);
  if (all.failedAirlines.length > 0) console.warn(`[travel-assistant] crane: ${all.failedAirlines.map((f) => `${f.airline}: ${f.error}`).join("; ")}`);
  const { result: leg, hidden } = applyTimePreference(all, pref);
  const { text, waiting } = craneQuoteText(airlines, leg, all);
  const window = pref ? `${timeWindowLabel(pref)}\n${leg.options.length === 0 && hidden > 0 ? "No flights depart in this window. Ask without the time to see the others that day.\n" : ""}` : "";
  const reply = `${opts.legLabel ?? ""}${formatRouteHeader(from, to, date)}\nCrane sites only\n${window}\n${text}`.trim();
  if (leg.options.length > 0) await FlightSearchHistoryRepository.saveSearch(sessionId, leg, airlines);
  resetRouteSlots(slots);
  await ChatMemoryRepository.updateSlots(sessionId, slots);
  await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
  const craneWaiting = waiting.map((airline): ReturnLegFollowUp => ({
    origin: from, destination: to, date, timeOfDay: pref, airline: null, message, crane: true, waitingFor: airline, label: opts.legLabel,
  }));
  return { reply, result: leg, ...(craneWaiting.length > 0 ? { craneWaiting } : {}) };
}

// Searches the route in `slots` (one-way, or both legs of a round trip in
// one reply) and builds the quote. legLabel prefixes a one-way quote's
// header ("Outbound — " / "Return — ") when it is half of a round trip.
async function runFlightQuote(
  sessionId: string,
  slots: ConversationSlots,
  message: string,
  opts: { legLabel?: string; deadlineAt?: number } = {}
): Promise<OrchestratorOutput> {
  const session = { id: sessionId };
  const input = { message };

  if (!BASE_URL || !API_KEY) {
    const reply = "The search service isn't configured yet — ask an admin to check CONNECTOR_SERVICE_URL.";
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }

  // Airlines the customer named ("airpeace lagos to abuja 15 dec"): only those
  // are searched and shown. Named in this message, or earlier in this same
  // request (the airline slot is cleared after every quote).
  const chosen = airlinesNamedIn(input.message).length > 0 ? airlinesNamedIn(input.message) : airlinesNamedIn(slots.airline);
  const chosenNames = chosen.map((id) => airlineChoice(id)?.name ?? id);
  const airlines = airlinesForChosen(chosen, airlinesToQuery(null, slots.origin, slots.destination, true));
  if (chosen.length > 0 && airlines.length === 0) {
    const reply = `${joinNames(chosenNames)} ${chosenNames.length > 1 ? "don't" : "doesn't"} fly ${slots.origin} to ${slots.destination}. Send the route again without the airline name to see every airline on it.`;
    resetRouteSlots(slots);
    await ChatMemoryRepository.updateSlots(session.id, slots);
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }
  // Economy only unless the message asks for "biz"/"business", "premium", or
  // several ("biz and eco").
  const cabins = requestedCabins(input.message);
  // Time of day ("afternoon"): each direction keeps only the flights that
  // DEPART in its window, with a line saying so (or that none depart then).
  const timePref = slots.timeOfDay ?? timePreferences(input.message);
  const withinTime = <T extends FlightSearchResult>(leg: T, pref: TimeOfDay | null) => {
    const { result, hidden } = applyTimePreference(leg, pref);
    if (!pref) return { leg: result, note: "" };
    const none =
      result.options.length === 0 && hidden > 0
        ? `No flights depart in this window. ${hidden} other flight${hidden === 1 ? "" : "s"} that day — ask without the time to see ${hidden === 1 ? "it" : "them"}.\n`
        : "";
    return { leg: result, note: `${timeWindowLabel(pref)}\n${none}` };
  };
  const searchStartedAt = Date.now();
  const wording = await editedWording();
  // Quote extras (WhatsApp bot and website): bold airline names, a line
  // naming any airline that couldn't be reached, and direct booking links.
  const legText = (leg: FlightSearchResult & { failedAirlines: FailedAirline[] }, from: string, to: string, date: string, all: FlightSearchResult = leg) => {
    // `all`: the same leg before the time-of-day filter — an airline with fares
    // only outside the window still counts as having fares (no "no flights"
    // line, no booking link); the time note above the quote explains it.
    const parts: string[] = [];
    // Fares first; with none, one short status block (the route and date are
    // already in the header line above).
    const status: string[] = [];
    const nothingFound = chosen.length === 0 && all.options.length === 0;
    if (chosen.length > 0) parts.push(`Showing only: ${joinNames(chosenNames)}`);
    if (leg.options.length > 0) parts.push(formatLeg(leg, { boldAirlineNames: true, stopCity: looksInternational(from, to) ? cityOf : undefined }));
    // A chosen airline with no fare is named (Arik / Overland never have live
    // fares: their booking link below says it).
    for (const id of chosenWithoutFares({ ...leg, options: all.options }, chosen)) {
      if (!(LINK_CHECK_AIRLINES as readonly string[]).includes(id)) status.push(`No ${airlineChoice(id)?.name ?? id} flights available for this date.`);
    }
    // Air Peace / Aero / Arik / Ibom: a booking link only when no live fares
    // came back for them; with a link, they aren't listed as unreachable.
    const withFares = new Set(all.options.map((o) => o.airline));
    const pricedAirlines = new Set(
      airlinesServingRoute(from, to).filter((a) => withFares.has(AIRLINE_KEY_TO_DISPLAY_NAME[a] ?? a))
    );
    // No link for an airline that doesn't fly the route; Arik / Overland
    // links whenever FlyBro lists them on the route.
    const doesntFly = leg.failedAirlines.filter((f) => /doesn'?t fly|no flight scheduled/i.test(f.error)).map((f) => f.airline);
    // With airlines chosen, booking links only for those.
    const notChosen = chosen.length > 0 ? Object.keys(DIRECT_LINK_AIRLINES).filter((a) => !chosen.includes(a)) : [];
    const skipLinks = new Set<string>([...pricedAirlines, ...doesntFly, ...notChosen]);
    const failed = new Set(leg.failedAirlines.map((f) => f.airline));
    const flyRoute = new Set<string>(
      (LINK_CHECK_AIRLINES as readonly string[]).filter((a) => airlines.includes(a) && !failed.has(a))
    );
    const linkAirlines = new Set<string>([...FLYBRO_AIRLINES, ...LINK_CHECK_AIRLINES]);
    const unreachable = leg.failedAirlines.filter(
      (f) => !/doesn'?t fly|no flight scheduled/i.test(f.error) && !linkAirlines.has(f.airline) && f.airline !== "GOOGLEFLIGHTS" // never name the search service
    );
    if (unreachable.length > 0) {
      status.push(`Couldn't reach: ${unreachable.map((f) => AIRLINE_KEY_TO_DISPLAY_NAME[f.airline] ?? f.airline).join(", ")}`);
    }
    const links = directBookingLinksBlock(from, to, date, skipLinks, flyRoute);
    // Nothing that day and no link to offer: say there's no flight, with the
    // next date one flies (TDIS, 2026-12-19), not "no Economy fares".
    if (nothingFound) status.unshift(links ? `No live ${describeCabins(cabins)} fares found.` : describeAllFailed(leg.failedAirlines, airlines, wording));
    if (status.length > 0) parts.push(status.join("\n"));
    if (links) parts.push(links);
    return parts.join("\n\n-----------------------\n\n");
  };
  // With links, a quote is still worth sending when no live fares came back.
  const hasDirectLinks = (from: string, to: string, date: string) =>
    directBookingLinksBlock(from, to, date, new Set(chosen.length > 0 ? Object.keys(DIRECT_LINK_AIRLINES).filter((a) => !chosen.includes(a)) : [])) !== "";

  try {
    if (slots.isRoundTrip) {
      // Both legs across every airline run fully concurrently — measured
      // against the real deployed connector-service: 8 simultaneous
      // Playwright searches (4 airlines x 2 legs) all succeeded in ~25-31s
      // total, vs. sequential summing to 150s+ and blowing the 60s
      // Vercel function timeout (the actual root cause of the "Something
      // went wrong" failures this replaces). The old "Railway can't
      // handle concurrent Chromium" assumption was tested and found false
      // with current resources.
      const [outboundAll, backAll] = (await Promise.all([
        searchAllAirlines(airlines, slots.origin!, slots.destination!, slots.date!, true, cabins, { airlineHint: input.message, deadlineAt: opts.deadlineAt }),
        searchAllAirlines(airlines, slots.destination!, slots.origin!, slots.returnDate!, true, cabins, { airlineHint: input.message, deadlineAt: opts.deadlineAt }),
      ])).map((r) => keepChosenAirlines(r, chosen));
      logSearchTiming("round-trip", airlines, searchStartedAt, [outboundAll, backAll]);
      // Each direction filtered on its own (same time unless the customer gave two).
      const out = withinTime(outboundAll, timePref.outbound);
      const ret = withinTime(backAll, timePref.return);
      const outbound = out.leg;
      const back = ret.leg;

      if (outbound.failedAirlines.length + back.failedAirlines.length > 0) {
        console.warn(
          `[travel-assistant] partial airline failures — outbound: [${outbound.failedAirlines.map((f) => f.airline).join(", ")}], return: [${back.failedAirlines.map((f) => f.airline).join(", ")}]`
        );
      }

      // With airlines chosen, the quote itself says which have no flights.
      if (
        chosen.length === 0 &&
        outboundAll.options.length === 0 &&
        backAll.options.length === 0 &&
        !hasDirectLinks(slots.origin!, slots.destination!, slots.date!) &&
        !hasDirectLinks(slots.destination!, slots.origin!, slots.returnDate!)
      ) {
        const reply = describeAllFailed([...outbound.failedAirlines, ...back.failedAirlines], airlines, await editedWording());
        await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
        return { reply };
      }

      // One after the other, so the two legs get consecutive reference numbers.
      const outboundRecord = outbound.options.length > 0 ? await FlightSearchHistoryRepository.saveSearch(session.id, outbound, airlines) : null;
      const backRecord = back.options.length > 0 ? await FlightSearchHistoryRepository.saveSearch(session.id, back, airlines) : null;

      const reply =
        `Outbound — ${formatRouteHeader(slots.origin!, slots.destination!, slots.date!)}\n${out.note}\n${legText(outbound, slots.origin!, slots.destination!, slots.date!, outboundAll)}` +
        (outboundRecord ? `\nRef: ${outboundRecord.referenceId}` : "") +
        `\n\n` +
        `Return — ${formatRouteHeader(slots.destination!, slots.origin!, slots.returnDate!)}\n${ret.note}\n${legText(back, slots.destination!, slots.origin!, slots.returnDate!, backAll)}` +
        (backRecord ? `\nRef: ${backRecord.referenceId}` : "");

      await NotificationRepository.create(
        session.id,
        "QUOTE_GENERATED",
        "Flight quote ready",
        `${slots.origin} ⇄ ${slots.destination} round-trip results are ready`,
        { referenceIds: [outboundRecord?.referenceId, backRecord?.referenceId].filter(Boolean) }
      );

      resetRouteSlots(slots);
      await ChatMemoryRepository.updateSlots(session.id, slots);
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply, outbound, return: back };
    }

    const dataAll = keepChosenAirlines(await searchAllAirlines(airlines, slots.origin!, slots.destination!, slots.date!, true, cabins, { airlineHint: input.message, deadlineAt: opts.deadlineAt }), chosen);
    logSearchTiming("one-way", airlines, searchStartedAt, [dataAll]);
    const one = withinTime(dataAll, timePref.outbound);
    const data = one.leg;

    if (data.failedAirlines.length > 0) {
      console.warn(`[travel-assistant] partial airline failures: [${data.failedAirlines.map((f) => f.airline).join(", ")}]`);
    }

    if (chosen.length === 0 && dataAll.options.length === 0 && !hasDirectLinks(slots.origin!, slots.destination!, slots.date!)) {
      const failed = describeAllFailed(data.failedAirlines, airlines, await editedWording());
      const reply = `${opts.legLabel ?? ""}${formatRouteHeader(slots.origin!, slots.destination!, slots.date!)}\n${failed}`;
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return { reply };
    }

    const record = data.options.length > 0 ? await FlightSearchHistoryRepository.saveSearch(session.id, data, airlines) : null;
    const reply =
      `${opts.legLabel ?? ""}${formatRouteHeader(slots.origin!, slots.destination!, slots.date!)}\n${one.note}\n${legText(data, slots.origin!, slots.destination!, slots.date!, dataAll)}` +
      (record ? `\nRef: ${record.referenceId}` : "");
    await NotificationRepository.create(
      session.id,
      "QUOTE_GENERATED",
      "Flight quote ready",
      `${slots.origin} → ${slots.destination} results are ready`,
      { referenceId: record?.referenceId ?? null }
    );
    resetRouteSlots(slots);
    await ChatMemoryRepository.updateSlots(session.id, slots);
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply, result: data };
  } catch (err) {
    console.error("[travel-assistant] orchestrator search failed:", err);
    const reason = err instanceof Error ? err.message : String(err);
    // Users of this chat are TDIS staff, not the public — surfacing the
    // actual reason is deliberate, per explicit product direction, so it
    // can be relayed to Muhammed (the developer) to fix.
    const reply = `I couldn't complete that search just now — mind trying again in a moment? Please tell Muhammed the reason for the error, and he'll fix it: "${reason}"`;
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return { reply };
  }
}

// Customers never see where a search looked (airline sites, flight search
// services) or why one failed — only whether there's a flight (2026-12-13).
export const NO_FLIGHT_REPLY = "Sorry, there's no flight for this route on this date. Kindly search another date.";
export const SEARCH_FAILED_REPLY = "Sorry, I couldn't complete that search just now. Kindly try again in a moment.";

type Wording = (key: string, vars?: Record<string, string | number | null | undefined>) => string;
const DEFAULT_WORDING: Wording = (key, vars) => resolveTemplate(key, new Map(), vars);

export function describeAllFailed(failedAirlines: FailedAirline[], queriedAirlines: readonly string[] = [], say: Wording = DEFAULT_WORDING): string {
  if (failedAirlines.length > 0) {
    console.warn(`[travel-assistant] no options: ${failedAirlines.map((f) => `${f.airline}: ${f.error}`).join("; ")}`);
  }
  const answered = (f: FailedAirline) => /doesn'?t fly|no flight scheduled/i.test(f.error);
  // International: the Nigerian airlines never fly it; only the international search counts.
  const international = queriedAirlines.includes("GOOGLEFLIGHTS");
  const counted = international ? failedAirlines.filter((f) => f.airline === "GOOGLEFLIGHTS") : failedAirlines;
  // Every airline (or the international search) couldn't be reached: an outage, not an answer.
  const queriedCount = international ? 1 : queriedAirlines.length || failedAirlines.length;
  if (counted.length > 0 && counted.length >= queriedCount && !counted.some(answered)) return say("quote.search_failed");

  // The earliest date an airline says it flies next, if any.
  const nextDates = failedAirlines
    .map((f) => f.error.match(/next available date is ([^;.)]+)/i)?.[1]?.trim())
    .filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const none = say("quote.no_flight");
  return nextDates.length > 0 ? `${none}\n${say("quote.next_date", { date: nextDates[0] })}` : none;
}

const FAILURE_CLAIM_PATTERNS = [/couldn'?t find/i, /couldn'?t reach/i, /no flights/i, /search failed/i, /didn'?t find/i];

// Heuristic, not perfect — but a reply that reads like it's reporting a
// failed search while no search has even started is worse than a
// heuristic false positive occasionally swapping in a plain clarifying
// question instead.
function looksLikeFalseFailureClaim(reply: string): boolean {
  return FAILURE_CLAIM_PATTERNS.some((p) => p.test(reply));
}

const SLOT_LABELS: Record<string, string> = {
  origin: "departure city",
  destination: "destination",
  date: "travel date",
  returnDate: "return date",
};

function buildClarifyingQuestion(missing: readonly string[]): string {
  const labels = missing.map((m) => SLOT_LABELS[m] ?? m);
  const joined =
    labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `Sure — what ${labels.length === 1 ? "is" : "are"} the ${joined} you'd like me to check?`;
}

function logSearchTiming(
  kind: string,
  airlines: readonly string[],
  startedAt: number,
  results: Array<FlightSearchResult & { failedAirlines: FailedAirline[] }>
): void {
  const totalMs = Date.now() - startedAt;
  const totalOptions = results.reduce((sum, r) => sum + r.options.length, 0);
  const failed = [...new Set(results.flatMap((r) => r.failedAirlines.map((f) => f.airline)))];
  console.log(
    `[travel-assistant] TIMING kind=${kind} airlines=[${airlines.join(",")}] totalMs=${totalMs} options=${totalOptions} failed=[${failed.join(",")}]`
  );
}

// ─── Deterministic booking/search intent (no LLM) ──────────────────────
//
// Confirmed live (2026-08-10): Groq's free-tier model (llama-3.3-70b-
// versatile) needed the SAME booking message repeated several times
// before it reliably classified/extracted it — a genuine quality gap
// versus what OpenAI's gpt-4o-mini did before it, not just occasional
// flakiness. But almost every field this path actually needs — route,
// date, passenger name/phone/email, airline, cabin class, round-trip —
// was ALREADY being cross-checked against the raw message via
// deterministic regex elsewhere in this file (messageActuallyNamesAirline,
// messageActuallyRequestsPremiumCabin, the ROUND_TRIP_* guards in
// mergeEntitiesIntoSlots, the email/phone raw-text fallbacks) precisely
// because the LLM kept getting them wrong on its own. The booking/search
// path never really needed an LLM's fuzzy understanding to begin with —
// this tries to classify AND extract the entire turn with zero LLM
// involvement. Returning null falls through to the LLM exactly as before,
// so small talk, staff questions, sales questions, and anything genuinely
// open-ended (including short contextual follow-ups like "3" or a bare
// date answering "what date would you like to return?") are untouched.
//
// Bias throughout is toward "extract nothing" over "extract something
// wrong" — a missing field just becomes a follow-up question the app
// already knows how to ask (collectBookingGaps/buildClarifyingQuestion),
// exactly the same as a genuinely partial human message across turns. A
// WRONG field (misclassified intent, wrong airline, wrong route) is the
// only real risk, so every extractor here returns null/skips rather than
// guesses whenever it isn't confident.

const NAME_LINE_PATTERN = /^[A-Za-z][A-Za-z'.-]*(?:\s+[A-Za-z][A-Za-z'.-]*){0,3}$/;

// Short, specific denylist of lines that structurally match NAME_LINE_PATTERN
// but are clearly not a passenger name — kept small deliberately; anything
// not on this list gets treated as a name candidate rather than guessing
// at every possible non-name word.
const NAME_LINE_STOPWORDS = new Set([
  "book", "hold", "reserve", "flight", "flights", "economy", "business",
  "premium", "today", "tomorrow", "thanks", "thank you", "please", "copy",
]);

// CORRECTED (2026-08-10, live): "Abv los tomorrow" (a route+date on its own
// line, no explicit trigger verb, no dash/slash between the two airports)
// still structurally matches NAME_LINE_PATTERN and wasn't equal to any
// whole-line entry in NAME_LINE_STOPWORDS ("tomorrow" is a stopword, but
// only as an exact whole-line match — "Abv los tomorrow" as a full line
// never equals it), so it was wrongly treated as an additional-passenger
// name. Reject a candidate line outright if it contains a route
// connector or any date-ish word, wherever the stopwords-as-whole-line
// check doesn't already cover it.
const ROUTE_OR_DATE_WORD_PATTERN =
  /\b(?:to|today|tomorrow|tonight|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

// Trailing age annotation — the natural way a user indicates a child or
// infant passenger, e.g. "Muhammed Wahab, 7 years" / ", age 7" / "(7 yrs)".
// NAME_LINE_PATTERN is letters-only, so a line carrying one of these used
// to fail the whole-line match and get silently DROPPED instead of
// captured as an additional passenger — confirmed live: real BookingJob
// rows show additionalPassengers: null for exactly this message shape
// ("Mr John Doe" / "Muhammed wahab, 7 years" on consecutive lines), which
// is also why plain multi-adult bookings failed whenever the user gave
// every passenger's age out of habit, adult or not. Stripped BEFORE the
// name pattern is tested, so the remaining name portion still has to look
// like a real name.
const TRAILING_AGE_PATTERN = /[\s,\-(]+(?:age[d]?\s*)?(\d{1,3})\s*(?:years?\s*old|yrs?|y\.?o\.?|years?)?\)?\s*$/i;

function stripTrailingAge(line: string): { nameOnly: string; ageYears: number | null } {
  const match = line.match(TRAILING_AGE_PATTERN);
  if (!match || match.index === undefined) return { nameOnly: line, ageYears: null };
  const age = parseInt(match[1], 10);
  if (!Number.isFinite(age) || age < 0 || age > 120) return { nameOnly: line, ageYears: null };
  return { nameOnly: line.slice(0, match.index).trim(), ageYears: age };
}

// Age bands match the ones the airlines' own portals use (e.g. Arik's
// "ADULTS (12+)" / "CHILDREN (2-12)" / "INFANTS (0-2)").
function classifyPassengerType(ageYears: number | null): "ADULT" | "CHILD" | "INFANT" {
  if (ageYears == null) return "ADULT";
  if (ageYears < 2) return "INFANT";
  if (ageYears < 12) return "CHILD";
  return "ADULT";
}

// The exact birthdate isn't knowable from a stated age alone — approximate
// to today's month/day in the appropriate birth year, which is good enough
// for an airline portal's DOB field (it only needs to resolve to the
// stated age bracket, not be pixel-accurate).
function approximateDateOfBirthFromAge(ageYears: number): string {
  const now = new Date();
  const year = now.getFullYear() - ageYears;
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function looksLikeNameLine(nameOnly: string): boolean {
  if (!nameOnly || !NAME_LINE_PATTERN.test(nameOnly)) return false;
  const lower = nameOnly.toLowerCase();
  if (NAME_LINE_STOPWORDS.has(lower)) return false;
  if (ROUTE_OR_DATE_WORD_PATTERN.test(nameOnly)) return false;
  // CORRECTED (2026-08-11, live): same gap as ROUTE_OR_DATE_WORD_PATTERN
  // above, different word category — "Book United for" (the message's own
  // airline-selection line) structurally matches NAME_LINE_PATTERN and
  // isn't an exact whole-line NAME_LINE_STOPWORDS entry, so it was taken
  // as a genuine passenger name and actually booked as an extra passenger
  // alongside the real one (confirmed live: PNR AB9YHI ended up with a
  // "BOOKUNITED FOR" passenger next to "ANJOLAOLUWAPRAISE"). Reject
  // outright whenever the line contains a booking trigger verb anywhere
  // in it, not just as the whole line — a real name is never going to
  // contain "book"/"hold"/"reserve" as a standalone word.
  if (BOOKING_VERB_PATTERN.test(nameOnly)) return false;
  if (Object.prototype.hasOwnProperty.call(AIRLINE_NAME_MATCHERS, lower)) return false;
  if (EMAIL_SEARCH_RE.test(nameOnly) || findPhoneInText(nameOnly)) return false;
  return true;
}

interface DeterministicPassenger {
  title: string | null;
  fullName: string;
  ageYears: number | null;
}

// Strategy A: one passenger name per line — the WhatsApp format seen in
// essentially every real booking screenshot this session (route on one
// line, then each passenger on its own line, then email, then phone).
function extractPassengerLines(rawMessage: string): DeterministicPassenger[] {
  const lines = rawMessage
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const passengers: DeterministicPassenger[] = [];
  for (const line of lines) {
    const { nameOnly, ageYears } = stripTrailingAge(line);
    if (!looksLikeNameLine(nameOnly)) continue;
    const extracted = extractLeadingTitle(nameOnly);
    passengers.push({ title: extracted.title, fullName: extracted.rest, ageYears });
  }
  return passengers;
}

// Strategy B: "for NAME[, NAME2][ and NAME3]" — the single-line style used
// throughout systemPrompt.ts's own extraction examples (e.g. "book abuja
// to lagos tomorrow for muhammed abdulwahab ..."). Only tried when
// Strategy A found nothing, since a multi-line message is the more
// reliable/less ambiguous signal.
function extractPassengersAfterFor(rawMessage: string): DeterministicPassenger[] {
  const forMatch = rawMessage.match(/\bfor\s+/i);
  if (!forMatch || forMatch.index === undefined) return [];
  const afterFor = rawMessage.slice(forMatch.index + forMatch[0].length);

  // Cut the name span off at the first email, phone-shaped digit run, or
  // newline — whichever comes first — so a trailing contact-detail
  // sentence never gets swallowed into "the name".
  const emailMatch = afterFor.match(EMAIL_SEARCH_RE);
  const phoneMatch = afterFor.match(/\+?[\d][\d\s-]{8,17}\d/);
  const newlineIdx = afterFor.indexOf("\n");
  const cutPoints = [emailMatch?.index, phoneMatch?.index, newlineIdx === -1 ? undefined : newlineIdx].filter(
    (n): n is number => n !== undefined
  );
  const cutAt = cutPoints.length > 0 ? Math.min(...cutPoints) : afterFor.length;
  const nameSpan = afterFor.slice(0, cutAt).trim().replace(/[.,]+$/, "");
  if (!nameSpan) return [];

  // Multiple passengers separated the same way systemPrompt.ts's own rules
  // describe to the LLM: commas, "and", or "plus".
  const pieces = nameSpan
    .split(/\s*,\s*|\s+and\s+|\s+plus\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);

  const passengers: DeterministicPassenger[] = [];
  for (const piece of pieces) {
    // A comma-separated bare age ("Muhammed Wahab, 7 years and Jane Smith")
    // splits into its own piece here, since this strategy's separator is
    // the same comma a natural age annotation uses — if a piece is JUST an
    // age with no name characters at all, attach it to the passenger just
    // pushed instead of discarding it as an invalid name on its own.
    const bareAgeMatch = piece.match(/^(?:age[d]?\s*)?(\d{1,3})\s*(?:years?\s*old|yrs?|y\.?o\.?|years?)?$/i);
    if (bareAgeMatch) {
      const age = parseInt(bareAgeMatch[1], 10);
      const last = passengers[passengers.length - 1];
      if (last && Number.isFinite(age) && age >= 0 && age <= 120) last.ageYears = age;
      continue;
    }
    const { nameOnly, ageYears } = stripTrailingAge(piece);
    if (!looksLikeNameLine(nameOnly)) continue;
    const extracted = extractLeadingTitle(nameOnly);
    passengers.push({ title: extracted.title, fullName: extracted.rest, ageYears });
  }
  return passengers;
}

function extractPassengers(rawMessage: string): DeterministicPassenger[] {
  const fromLines = extractPassengerLines(rawMessage);
  if (fromLines.length > 0) return fromLines;
  return extractPassengersAfterFor(rawMessage);
}

// Entry point — tries to classify AND fully extract this turn with zero
// LLM calls; returns null (fall through to the LLM) whenever it can't
// confidently do so.
function tryDeterministicIntentDetection(rawMessage: string): AssistantTurn | null {
  const parsed = parseFlightQuery(rawMessage);
  // Same signal already proven live in production (PR #59's deterministic
  // BOOK_ON_HOLD override) — a trigger verb plus real contact details is
  // an unambiguous booking, never a plain search.
  const hasContactDetail = EMAIL_SEARCH_RE.test(rawMessage) || findPhoneInText(rawMessage) !== null;
  // CORRECTED (2026-08-10, live): "ValueJet / Johnson Anya / Abv los
  // tomorrow / 21:15 / <phone> / <email>" — a complete booking spec with
  // full passenger contact details — fell through to a plain search
  // because it never says "book"/"hold"/"reserve" anywhere, and the LLM
  // then substituted the wrong airline on top of that. A message
  // containing BOTH an email AND a phone number can only be a booking —
  // a plain fare-comparison search never includes passenger contact
  // details at all — so that combination alone is just as unambiguous a
  // signal as an explicit trigger verb, verb or no verb.
  const hasBothContactDetails = EMAIL_SEARCH_RE.test(rawMessage) && findPhoneInText(rawMessage) !== null;
  const looksLikeBooking = (BOOKING_VERB_PATTERN.test(rawMessage) && hasContactDetail) || hasBothContactDetails;

  const airline = resolveNamedAirline(rawMessage);
  const cabinClass = messageActuallyRequestsPremiumCabin(rawMessage) ? "PREMIUM" : null;

  if (looksLikeBooking) {
    const passengers = extractPassengers(rawMessage);

    // Confidence gate: the regex-based extraction above only reliably
    // handles the single clean-passenger case (Strategy A's one-name-
    // per-line format). Zero passengers found (despite this message
    // clearly being a booking, per looksLikeBooking above) means the
    // extraction missed something real, rather than the message genuinely
    // having none. More than one passenger means Strategy B's riskier
    // comma/"and"/"plus" line-splitting kicked in — the exact pattern
    // behind this function's own documented production bugs (see the
    // BOOKUNITED FOR incident above). Both cases fall through to the LLM
    // (runIntentDetection), which already has detailed multi-passenger
    // extraction examples in systemPrompt.ts and doesn't share this
    // regex's blind spots — per explicit product direction: multi-
    // passenger bookings were stressful specifically because this
    // deterministic layer never had an escape hatch for its own
    // uncertainty. Single-passenger bookings (the common, reliable case)
    // keep the fast deterministic path unchanged below.
    if (passengers.length !== 1) {
      return null;
    }

    const emailMatch = rawMessage.match(EMAIL_SEARCH_RE);
    const phone = findPhoneInText(rawMessage);

    const entities = emptyChatEntities();
    if (parsed.origin) entities.origin = parsed.origin;
    if (parsed.destination) entities.destination = parsed.destination;
    if (parsed.date) entities.date = parsed.date;
    if (parsed.isRoundTrip && parsed.returnDate) entities.returnDate = parsed.returnDate;
    entities.airline = airline;
    entities.cabinClass = cabinClass;
    entities.passengerEmail = emailMatch ? emailMatch[0] : null;
    entities.passengerPhone = phone;

    if (passengers.length > 0) {
      const lead = passengers[0];
      entities.passengerTitle = lead.title;
      entities.passengerFullName = lead.fullName;
      entities.passengerGenderGuess = lead.title ? null : guessGenderFromFirstName(lead.fullName);
      if (passengers.length > 1) {
        entities.additionalPassengers = passengers.slice(1).map((p) => {
          const type = classifyPassengerType(p.ageYears);
          return {
            fullName: p.fullName,
            title: p.title,
            genderGuess: p.title ? null : guessGenderFromFirstName(p.fullName),
            // A stated age (see stripTrailingAge) classifies CHILD/INFANT
            // correctly instead of always defaulting to ADULT — an
            // approximate DOB comes along with it so the portal's DOB
            // field is filled immediately rather than needing a follow-up
            // question. No age given still safely defaults to ADULT, same
            // as before.
            type,
            dateOfBirth: type !== "ADULT" && p.ageYears != null ? approximateDateOfBirthFromAge(p.ageYears) : null,
          };
        });
      }
    }

    return {
      intent: "BOOK_ON_HOLD",
      entities,
      missingRequiredSlots: [],
      reply: "Got it — let me get that hold started.",
    };
  }

  // FLIGHT_SEARCH — only when the route was confidently parsed (an
  // explicit "from X to Y", "X-Y"/"X/Y", or clearly-bounded airport-name
  // match — see parseFlightQuery's own "high" vs "low" confidence logic).
  // A low-confidence match is NOT trusted here, since it comes from a
  // looser scan that can false-positive on ordinary text — that falls
  // through to the LLM rather than risk searching the wrong airports.
  if (parsed.confidence === "high" && parsed.origin && parsed.destination) {
    const entities = emptyChatEntities();
    entities.origin = parsed.origin;
    entities.destination = parsed.destination;
    entities.date = parsed.date;
    entities.airline = airline;
    entities.cabinClass = cabinClass;
    if (parsed.isRoundTrip && parsed.returnDate) entities.returnDate = parsed.returnDate;

    return {
      intent: parsed.isRoundTrip ? "FLIGHT_SEARCH_ROUND_TRIP" : "FLIGHT_SEARCH_ONE_WAY",
      entities,
      missingRequiredSlots: [],
      reply: "Let me check that for you.",
    };
  }

  return null;
}

async function runIntentDetection(
  message: string,
  slots: ConversationSlots,
  priorMessages: { role: string; text: string }[]
): Promise<AssistantTurn> {
  const history: ChatMessage[] = priorMessages.map((m) => ({
    role: m.role === "USER" ? "user" : "assistant",
    content: m.text,
  }));

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "system", content: STAFF_KNOWLEDGE },
    {
      role: "system",
      content: `Today's date: ${new Date().toISOString().slice(0, 10)}. Remembered slots so far: ${JSON.stringify(
        slots
      )}.`,
    },
    ...history,
    { role: "user", content: message },
  ];

  const raw = await jsonCompletion(messages);
  const parsed = JSON.parse(raw) as Partial<AssistantTurn>;

  return {
    intent: parsed.intent ?? "UNKNOWN",
    entities: {
      origin: parsed.entities?.origin ?? null,
      destination: parsed.entities?.destination ?? null,
      date: parsed.entities?.date ?? null,
      returnDate: parsed.entities?.returnDate ?? null,
      adults: parsed.entities?.adults ?? null,
      children: parsed.entities?.children ?? null,
      infants: parsed.entities?.infants ?? null,
      airline: parsed.entities?.airline ?? null,
      cabinClass: parsed.entities?.cabinClass ?? null,
      passengerTitle: parsed.entities?.passengerTitle ?? null,
      passengerFullName: parsed.entities?.passengerFullName ?? null,
      passengerPhone: parsed.entities?.passengerPhone ?? null,
      passengerEmail: parsed.entities?.passengerEmail ?? null,
      passengerGenderGuess: parsed.entities?.passengerGenderGuess ?? null,
      additionalPassengers: parsed.entities?.additionalPassengers ?? null,
    },
    missingRequiredSlots: parsed.missingRequiredSlots ?? [],
    reply: parsed.reply ?? "Sorry, could you rephrase that?",
  };
}

function mergeEntitiesIntoSlots(slots: ConversationSlots, turn: AssistantTurn, rawMessage: string): void {
  const e = turn.entities;
  // Captured BEFORE the overwrites below, purely to detect "this message
  // describes a different flight than whatever was already in slots" —
  // see the cabinClass reset this drives further down.
  const priorOrigin = slots.origin;
  const priorDestination = slots.destination;
  const priorDate = slots.date;
  correctAirportsFromText(e, rawMessage);
  if (e.origin) slots.origin = e.origin.toUpperCase();
  if (e.destination) slots.destination = e.destination.toUpperCase();
  if (e.date) slots.date = e.date;
  // A message that restates origin/destination/date and any of them
  // actually DIFFER from what was already stored reads as a fresh, distinct
  // booking spec, not a single-field answer to a still-pending gap
  // question (those never restate the full route). Used below to decide
  // whether a leftover cabinClass from an abandoned earlier attempt should
  // still apply to THIS one.
  const describesADifferentFlight =
    Boolean(e.origin) &&
    Boolean(e.destination) &&
    Boolean(e.date) &&
    (e.origin!.toUpperCase() !== priorOrigin || e.destination!.toUpperCase() !== priorDestination || e.date !== priorDate);
  if (describesADifferentFlight) {
    // A leftover flight-time selection (or the options list it was chosen
    // from) is scoped to whichever route/date it was picked for — carrying
    // it into a different flight would silently skip asking which departure
    // time to use on THIS route, or worse, apply a choice that was never
    // actually offered for it.
    slots.selectedDepartureTime = null;
    slots.selectedReturnTime = null;
    slots.pendingDepartureTimeOptions = null;
    slots.pendingReturnTimeOptions = null;
  }
  // Trip-type is decided by what's actually IN this message, never by
  // field order or the LLM's own returnDate claim on faith — see
  // countDateExpressions/ROUND_TRIP_KEYWORD_PATTERN above. Rules (product
  // spec): 1 date ⇒ one-way, 2+ dates ⇒ round trip, explicit
  // return/round-trip wording ⇒ round trip even before a return date is
  // known.
  const messageHasReturnKeyword = ROUND_TRIP_KEYWORD_PATTERN.test(rawMessage);
  const roundTripSupported = messageHasReturnKeyword || countDateExpressions(rawMessage) >= 2;
  if (e.returnDate) {
    if (roundTripSupported) {
      slots.returnDate = e.returnDate;
      slots.isRoundTrip = true;
    } else if (!slots.date && !e.date) {
      // Rule 5 safety net: this message only ever gave ONE date and no
      // return wording, so the LLM's "returnDate" is really just the
      // outbound date that got misfiled (the exact field-order bug this
      // guard exists for) — use it as the date rather than discard real
      // information the user gave, and don't mark this a round trip.
      slots.date = e.returnDate;
    }
    // else: a lone stray returnDate with an outbound date already known
    // some other way — drop it rather than guess at a round trip.
  } else if (messageHasReturnKeyword) {
    // Round trip stated explicitly but no return date given yet (e.g.
    // "round trip LOS to ABV on 6 August") — mark it so the app asks for
    // the return date, without inventing one.
    slots.isRoundTrip = true;
  }
  if (e.adults != null) slots.adults = e.adults;
  if (e.children != null) slots.children = e.children;
  if (e.infants != null) slots.infants = e.infants;
  // "Afternoon" etc. may come in any message of the request; kept until the quote.
  const tod = timePreferences(rawMessage);
  if (tod.outbound || tod.return) slots.timeOfDay = tod;
  // Reproduced bug (two rounds): the LLM would re-extract an airline
  // entity on a totally unrelated later turn just because that airline
  // was mentioned earlier in conversation HISTORY, not because the
  // current message names it — silently narrowing an unrelated search to
  // one carrier. Prompt-tuning alone isn't reliable enough here (the
  // model isn't perfectly deterministic), so this is checked directly
  // against the raw current message text instead of trusting the LLM's
  // entity extraction on faith.
  if (e.airline && messageActuallyNamesAirline(rawMessage, e.airline)) {
    slots.airline = e.airline;
  } else {
    // Reproduced bug, opposite direction from the one above: the LLM's
    // BOOK_ON_HOLD-specific extraction checklist never explicitly called
    // out "airline" (only route/date/passenger fields were), so it
    // sometimes just skipped extracting it even when the message plainly
    // named one — confirmed live: "United Nigeria ABV-LOS tomorrow for
    // John Doe..." booked Enugu Air instead. Same "don't trust the LLM
    // alone for a field that decides WHICH AIRLINE gets booked" caution,
    // just checked directly against the raw text as a fallback rather
    // than only as a guard on the LLM's own claim.
    const namedInRawText = resolveNamedAirline(rawMessage);
    if (namedInRawText) slots.airline = namedInRawText;
  }
  // Normalized to a controlled value — never stores the LLM's raw free
  // text verbatim. "Premium Class"/"Premium"/"Business Class"/"Business"
  // all collapse to the same "PREMIUM" cabin-class preference (see
  // selectCheapestFare's category mode in VarsBookOnHold.ts, which
  // compares every Premium Economy/Premium Economy Flex/Business/Business
  // Flex fare and books the cheapest available one).
  if (e.cabinClass && /premium|business/i.test(e.cabinClass) && messageActuallyRequestsPremiumCabin(rawMessage)) {
    slots.cabinClass = "PREMIUM";
  } else if (describesADifferentFlight && !messageActuallyRequestsPremiumCabin(rawMessage)) {
    // Reproduced live: a booking that asked for Business class hit a
    // transient "trouble checking available times" error, which is
    // deliberately left retryable — every slot untouched — so a plain
    // "try again" doesn't force re-supplying the whole request (see the
    // retryable branch in handleAssistantMessage). Instead of retrying,
    // the user sent an entirely different booking (different airline/route)
    // that never mentioned cabin class at all, and the stale Business-class
    // preference silently carried into it, rejecting every Economy fare on
    // the new flight. cabinClass must default back to Economy whenever the
    // route it was set for is no longer the route being booked, same as
    // every other "don't trust carried-over state for a field that decides
    // WHICH FARE gets booked" guard in this function.
    slots.cabinClass = null;
  }
  // Passenger details (only ever populated on a Book-on-Hold turn). Trimmed;
  // blanks are ignored so a later turn can fill a gap without clobbering.
  if (e.passengerTitle?.trim()) slots.passengerTitle = e.passengerTitle.trim();
  if (e.passengerFullName?.trim()) {
    // ALWAYS attempt to strip a leading title word from the name, even when
    // the LLM ALSO gave a separate passengerTitle — confirmed live (e.g.
    // "Mr TestB emomidue Ibrahim") that the LLM can redundantly leave the
    // title as the first word of passengerFullName despite already
    // extracting it into passengerTitle too, otherwise polluting the
    // firstName with a leftover "Mr " prefix that the airline portal
    // rejects outright ("Please specify a valid firstname").
    const extracted = extractLeadingTitle(e.passengerFullName);
    const effectiveFullName = extracted.title ? extracted.rest : e.passengerFullName;
    if (!e.passengerTitle?.trim() && extracted.title) {
      slots.passengerTitle = extracted.title;
    }
    const words = effectiveFullName.trim().split(/\s+/).filter(Boolean);
    if (words.length === 1 && slots.passengerFirstName && !slots.passengerLastName) {
      // A single word arriving once the first name is already known reads as
      // answering "what's the last name?" specifically — filling that one
      // gap, not re-deriving the whole name from a single word.
      slots.passengerLastName = words[0];
    } else {
      const { firstName, lastName } = splitPassengerName(effectiveFullName);
      slots.passengerFirstName = firstName;
      slots.passengerLastName = lastName;
    }
  }
  if (e.passengerPhone?.trim()) slots.passengerPhone = e.passengerPhone.trim();
  if (e.passengerEmail?.trim()) slots.passengerEmail = e.passengerEmail.trim();
  // Additional passengers (multi-passenger PNR) — only ever populated once,
  // from the same message that named the lead passenger; not merged
  // incrementally field-by-field like the lead passenger's own slots above.
  // Title is resolved right here (same logic as the lead passenger's
  // resolvePendingPassengerTitle below): a supported title is kept as-is; no
  // title/an unsupported one is folded into the first name and defaulted
  // from a confident gender guess; anything still ambiguous is queued into
  // pendingAdditionalTitleConfirmations for handleBookOnHold to ask about,
  // one at a time, rather than ever guessing.
  if (!slots.additionalPassengers && e.additionalPassengers?.length) {
    const resolved: { type: "ADULT" | "CHILD" | "INFANT"; firstName: string; lastName: string; title: string | null; dateOfBirth: string | null }[] = [];
    const titlePending: { index: number; firstName: string; lastName: string }[] = [];
    const dobPending: { index: number; firstName: string; lastName: string }[] = [];
    e.additionalPassengers
      .filter((p) => p.fullName?.trim())
      .forEach((p, index) => {
        const type = p.type ?? "ADULT";
        const dateOfBirth = p.dateOfBirth?.trim() || null;
        let rawTitle = p.title?.trim() || null;
        // ALWAYS strip a leading title word from the name, same reasoning
        // as the lead passenger above — the LLM can redundantly leave it
        // there even when it also gave a separate title.
        const extracted = extractLeadingTitle(p.fullName);
        const effectiveFullName = extracted.title ? extracted.rest : p.fullName;
        if (!rawTitle && extracted.title) rawTitle = extracted.title;
        const { firstName, lastName } = splitPassengerName(effectiveFullName);

        const queueDobIfNeeded = (name: { firstName: string; lastName: string }) => {
          if (type !== "ADULT" && !dateOfBirth) dobPending.push({ index, ...name });
        };

        // Mstr/Mr/Miss/Ms (the child/infant-eligible titles) are already a
        // subset of ENUGU_SUPPORTED_TITLES, so this same check validates a
        // given title correctly for every passenger type — only the
        // gender-based DEFAULT below needs to differ for a child (Mstr, not
        // Mr, per the portal's own title dropdown for that passenger type).
        if (rawTitle && (ENUGU_SUPPORTED_TITLES as readonly string[]).some((t) => t.toLowerCase() === rawTitle.toLowerCase())) {
          resolved.push({ type, firstName, lastName, title: rawTitle, dateOfBirth });
          queueDobIfNeeded({ firstName, lastName });
          return;
        }
        const effectiveFirstName = rawTitle ? `${rawTitle} ${firstName}`.trim() : firstName;
        const maleTitle = type === "CHILD" ? "Mstr" : "Mr";
        if (p.genderGuess === "male") {
          resolved.push({ type, firstName: effectiveFirstName, lastName, title: maleTitle, dateOfBirth });
          queueDobIfNeeded({ firstName: effectiveFirstName, lastName });
        } else if (p.genderGuess === "female") {
          resolved.push({ type, firstName: effectiveFirstName, lastName, title: "Miss", dateOfBirth });
          queueDobIfNeeded({ firstName: effectiveFirstName, lastName });
        } else {
          resolved.push({ type, firstName: effectiveFirstName, lastName, title: null, dateOfBirth });
          titlePending.push({ index, firstName: effectiveFirstName, lastName });
          // Title unresolved takes priority — DOB is asked about afterward
          // (see the resolution order in handleBookOnHold), still queued
          // here so it isn't lost once title resolves.
          queueDobIfNeeded({ firstName: effectiveFirstName, lastName });
        }
      });
    slots.additionalPassengers = resolved;
    if (titlePending.length) slots.pendingAdditionalTitleConfirmations = titlePending;
    if (dobPending.length) slots.pendingAdditionalDateOfBirthConfirmations = dobPending;
  }

  // Reproduced live: the LLM occasionally comes back with route/date
  // extracted but passenger email/phone left null even though the raw
  // message plainly contains both — same class of "don't trust the LLM's
  // extraction on faith" issue messageActuallyNamesAirline already exists
  // for. Unlike a name, an email or phone number has a simple, reliable
  // pattern that doesn't need an LLM at all — check the raw text directly
  // as a safety net whenever the LLM didn't already provide one, so a
  // clearly-present contact detail can never get silently dropped into a
  // "please give me your email/phone" re-ask the user just answered.
  if (!slots.passengerEmail) {
    const emailMatch = rawMessage.match(EMAIL_SEARCH_RE);
    if (emailMatch) slots.passengerEmail = emailMatch[0];
  }
  if (!slots.passengerPhone) {
    const phoneFound = findPhoneInText(rawMessage);
    if (phoneFound) slots.passengerPhone = phoneFound;
  }
}

function messageActuallyNamesAirline(rawMessage: string, airline: string): boolean {
  const m = rawMessage.toLowerCase();
  // Direct substring match covers the common case (LLM echoes back
  // roughly what the user typed, e.g. "xejet" -> "xejet").
  if (m.includes(airline.toLowerCase())) return true;
  // CORRECTED (2026-08-09, live): the old fallback checked whether the
  // message mentions ANY known airline alias at all, not specifically one
  // that maps to the AIRLINE ARGUMENT being validated — reproduced live: a
  // message that plainly said "ValueJet" got booked/quoted against Enugu
  // Air instead, because the LLM's own extraction (wrongly) came back
  // "Enugu Air", the direct match correctly failed ("enugu" isn't in the
  // message), but the old "any alias present" fallback still passed since
  // the message DOES mention a known alias — just "valuejet", not
  // "enugu". That's backwards: a message naming a DIFFERENT airline than
  // the LLM's own claim should REJECT the claim, not validate it. Only
  // treat the LLM's claim as message-derived (rather than bled in from
  // conversation history) when the message mentions an alias for THIS
  // SPECIFIC airline — normalized through resolveNamedAirline so
  // "Enugu Air" and "enugu" both resolve to the same "ENUGU" key.
  const claimedKey = resolveNamedAirline(airline) ?? airline.toUpperCase();
  return Object.entries(AIRLINE_NAME_MATCHERS).some(([alias, key]) => key === claimedKey && m.includes(alias));
}

// Same reproduced-bug shape as messageActuallyNamesAirline above: the LLM
// set entities.cabinClass to "Premium" on a turn that never mentioned
// premium/business at all, apparently pulled from earlier conversation
// context rather than the current message — confirmed live (a plain
// Economy request got booked into Premium/Business unprompted). Cabin
// class must default to Economy unless the CURRENT message explicitly
// asks for it, so this is checked directly against the raw text instead
// of trusting the LLM's extraction on faith.
function messageActuallyRequestsPremiumCabin(rawMessage: string): boolean {
  return /\b(premium|business)\b/i.test(rawMessage);
}

// Same reproduced-bug shape again: the LLM sometimes set entities.returnDate
// on a message that only ever gave ONE travel date — e.g. a date arriving
// before the route instead of after apparently got misread as a return
// date rather than the outbound one, silently turning a one-way request
// into a round trip. Per explicit product rules: trip type is decided by
// counting actual dates/routes in the message and checking for explicit
// return wording, never by field order or trusting the LLM's own claim.
const ROUND_TRIP_KEYWORD_PATTERN = /\b(return(?:ing)?|round[\s-]?trip)\b/i;

const MONTH_NAMES = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATE_EXPRESSION_PATTERN = new RegExp(
  `\\b(?:${MONTH_NAMES})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b` + // "August 6th"
    `|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES})\\b` + // "6th August"
    `|\\b\\d{4}-\\d{1,2}-\\d{1,2}\\b` + // ISO "2026-08-06"
    `|\\b\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}\\b` + // "06/08/2026"
    `|\\btomorrow\\b|\\btoday\\b|\\btonight\\b` +
    `|\\b(?:next|this)\\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\b`,
  "gi"
);

// Counts distinct DATE-LIKE EXPRESSIONS in the message, not distinct
// calendar dates — "6 August" and "August 6" mentioned once each still
// count as 2 if both literally appear, which is fine: the rule this backs
// (Rule 5 — one date ⇒ never a round trip) only needs to distinguish "one
// date phrase given" from "two or more given", not de-duplicate values.
function countDateExpressions(rawMessage: string): number {
  return (rawMessage.match(DATE_EXPRESSION_PATTERN) ?? []).length;
}

function resetRouteSlots(slots: ConversationSlots): void {
  slots.origin = null;
  slots.destination = null;
  slots.date = null;
  slots.returnDate = null;
  slots.isRoundTrip = false;
  slots.airline = null;
  slots.cabinClass = null;
  slots.timeOfDay = null;
}

// ─── Book-on-Hold ───────────────────────────────────────────────────────

interface BookingGap {
  label: string;
}

// What's still needed before a hold can be placed — missing route/date slots
// plus passenger details, and email/phone that were given but don't validate.
function collectBookingGaps(slots: ConversationSlots): BookingGap[] {
  const gaps: BookingGap[] = [];
  if (!slots.origin) gaps.push({ label: "departure city" });
  if (!slots.destination) gaps.push({ label: "destination" });
  if (!slots.date) gaps.push({ label: "travel date" });
  if (slots.isRoundTrip && !slots.returnDate) gaps.push({ label: "return date" });
  if (!slots.passengerFirstName) gaps.push({ label: "passenger's first name" });
  if (!slots.passengerLastName) gaps.push({ label: "passenger's last name" });
  if (!slots.passengerPhone) gaps.push({ label: "passenger's phone number" });
  else if (!normalizePhone(slots.passengerPhone)) gaps.push({ label: "a valid phone number (that one didn't look right)" });
  if (!slots.passengerEmail) gaps.push({ label: "passenger's email" });
  else if (!EMAIL_RE.test(slots.passengerEmail)) gaps.push({ label: "a valid email address (that one didn't look right)" });
  return gaps;
}

function buildBookingClarifyingQuestion(gaps: BookingGap[]): string {
  const labels = gaps.map((g) => g.label);
  const joined =
    labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `Happy to place that hold. Could you give me the ${joined}?`;
}

function resetBookingSlots(slots: ConversationSlots): void {
  resetRouteSlots(slots);
  slots.passengerTitle = null;
  slots.passengerFirstName = null;
  slots.passengerLastName = null;
  slots.passengerPhone = null;
  slots.passengerEmail = null;
  slots.passengerDateOfBirth = null;
  slots.pendingDepartureTimeOptions = null;
  slots.pendingReturnTimeOptions = null;
  slots.selectedDepartureTime = null;
  slots.selectedReturnTime = null;
  slots.pendingTitleConfirmation = null;
  slots.additionalPassengers = null;
  slots.pendingAdditionalTitleConfirmations = null;
  slots.pendingAdditionalDateOfBirthConfirmations = null;
}

// Resolves a raw passenger title/first-name pair into a title Enugu Air's
// booking form actually accepts, without ever discarding what the customer
// gave or silently guessing wrong on a passenger's travel document. Three
// cases:
// 1. A supported title (Mr/Mrs/Ms/Dr/Miss/Mstr/Prof/Rev) was given — done,
//    no-op (this also makes the function safe to call on every turn: once
//    resolved, it stays resolved).
// 2. No title, or an UNSUPPORTED honorific (Chief/Honourable/Barrister/
//    Pastor/etc.) was given — fold it into firstName to preserve the
//    customer's identity (e.g. "Honourable John Brian" -> firstName
//    "Honourable John", lastName "Brian"), then pick Mr/Miss from the
//    gender guess IF confident.
// 3. Not confident (name is unisex/uncommon/ambiguous, or no guess was
//    supplied) — never guess. Set pendingTitleConfirmation so
//    handleBookOnHold asks and waits, same pattern as flight-time
//    disambiguation.
function resolvePendingPassengerTitle(
  slots: ConversationSlots,
  genderGuess: "male" | "female" | "unsure" | null
): void {
  if (!slots.passengerFirstName || slots.pendingTitleConfirmation) return;

  const rawTitle = slots.passengerTitle;
  if (rawTitle && (ENUGU_SUPPORTED_TITLES as readonly string[]).some((t) => t.toLowerCase() === rawTitle.toLowerCase())) {
    return; // already a real, usable title
  }

  const effectiveFirstName = rawTitle ? `${rawTitle} ${slots.passengerFirstName}`.trim() : slots.passengerFirstName;

  if (genderGuess === "male") {
    slots.passengerTitle = "Mr";
    slots.passengerFirstName = effectiveFirstName;
  } else if (genderGuess === "female") {
    slots.passengerTitle = "Miss";
    slots.passengerFirstName = effectiveFirstName;
  } else {
    slots.passengerTitle = null;
    slots.pendingTitleConfirmation = { firstName: effectiveFirstName, lastName: slots.passengerLastName ?? "" };
  }
}

const TITLE_CONFIRMATION_WORDS: Record<string, (typeof ENUGU_SUPPORTED_TITLES)[number]> = {
  mr: "Mr",
  mrs: "Mrs",
  ms: "Ms",
  miss: "Miss",
  dr: "Dr",
  doctor: "Dr",
  prof: "Prof",
  professor: "Prof",
  rev: "Rev",
  reverend: "Rev",
  mstr: "Mstr",
  master: "Mstr",
  male: "Mr",
  man: "Mr",
  he: "Mr",
  him: "Mr",
  female: "Miss",
  woman: "Miss",
  she: "Miss",
  her: "Miss",
};

// Parses the customer's answer to "please confirm the passenger's preferred
// title or gender" into one of Enugu's supported titles. Returns null if the
// reply doesn't clearly say — the caller re-asks rather than guessing.
function matchTitleConfirmation(rawMessage: string): (typeof ENUGU_SUPPORTED_TITLES)[number] | null {
  const words = rawMessage.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  for (const word of words) {
    if (TITLE_CONFIRMATION_WORDS[word]) return TITLE_CONFIRMATION_WORDS[word];
  }
  return null;
}

// Parses a reply answering "what's <child>'s date of birth?" — an explicit
// date, or a stated age converted to an approximate date of birth (today
// minus that many years/months). Returns "YYYY-MM-DD" or null if nothing
// recognizable is present. Deliberately only used against a message already
// known (via pendingAdditionalDateOfBirthConfirmations) to be answering
// exactly this question — a bare "7" is too ambiguous to scan out of
// arbitrary free text otherwise.
function parseDateOfBirthReply(text: string): string | null {
  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return isoMatch[0];

  const monthsMatch = text.match(/\b(\d{1,2})\s*(?:months?|mo)\b/i);
  if (monthsMatch) {
    const d = new Date();
    d.setMonth(d.getMonth() - parseInt(monthsMatch[1], 10));
    return d.toISOString().slice(0, 10);
  }

  const yearsMatch = text.match(/\b(\d{1,2})\s*(?:years?|yrs?)?\s*(?:old)?\b/i);
  if (yearsMatch) {
    const age = parseInt(yearsMatch[1], 10);
    if (age >= 0 && age <= 17) {
      const d = new Date();
      d.setFullYear(d.getFullYear() - age);
      return d.toISOString().slice(0, 10);
    }
  }
  return null;
}

// Parses a single explicit clock time out of free text into a canonical
// 24-hour "HH:MM" string — 12-hour with am/pm ("4 PM", "4:00 PM", "4pm") or
// 24-hour with a colon ("16:00"). Bare 4-digit 24-hour ("1600") is only
// recognized when the WHOLE (trimmed) text is just that number — safe for a
// standalone reply to "what time?", but scanning it out of arbitrary free
// text risks false positives (e.g. a 4-digit year like "2026" is also a
// valid-looking HHMM). Returns null if no unambiguous time is present —
// never guesses.
// minute === null means only an HOUR was stated (e.g. "7pm", "7 o'clock") —
// per explicit product direction, "7pm" should match ANY flight departing
// 19:00-19:59, not require an exact "19:00". A minute IS present whenever
// the user gave one explicitly ("7:30pm", "19:45", "1945").
interface ParsedTime {
  hour: number;
  minute: string | null;
}

function parseTimeExpression(text: string): ParsedTime | null {
  const twelveHour = text.match(/\b(1[0-2]|0?[1-9])(?::([0-5][0-9]))?\s*([ap])\.?m\.?\b/i);
  if (twelveHour) {
    let hour = parseInt(twelveHour[1], 10);
    const minute = twelveHour[2] ?? null;
    const isPM = /p/i.test(twelveHour[3]);
    if (isPM && hour !== 12) hour += 12;
    if (!isPM && hour === 12) hour = 0;
    return { hour, minute };
  }
  const withColon = text.match(/\b([01]?[0-9]|2[0-3]):([0-5][0-9])\b/);
  if (withColon) return { hour: parseInt(withColon[1], 10), minute: withColon[2] };
  const bareFourDigit = text.trim().match(/^([01][0-9]|2[0-3])([0-5][0-9])$/);
  if (bareFourDigit) return { hour: parseInt(bareFourDigit[1], 10), minute: bareFourDigit[2] };
  return null;
}

// Options are already shown zero-padded (e.g. "08:45"), but normalize
// defensively so a "H:MM" option would still compare equal to parseTimeExpression's output.
function normalizeOptionTime(opt: string): string {
  const m = opt.match(/^(\d{1,2}):(\d{2})$/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : opt;
}

// Resolves a ParsedTime against real flight options: an exact minute match
// when one was given, or — when only an hour was stated ("7pm") — whichever
// single option falls within that hour. More than one flight in the same
// hour is a genuine ambiguity (never guessed between); returns null so the
// caller falls through to asking, same as no match at all.
function findMatchingTimeOption(parsed: ParsedTime, options: string[]): string | null {
  if (parsed.minute !== null) {
    const exact = `${String(parsed.hour).padStart(2, "0")}:${parsed.minute}`;
    return options.find((opt) => normalizeOptionTime(opt) === exact) ?? null;
  }
  const inHour = options.filter((opt) => parseInt(normalizeOptionTime(opt).split(":")[0], 10) === parsed.hour);
  return inHour.length === 1 ? inHour[0] : null;
}

// Matches a free-text reply against a list of candidate departure times
// (e.g. "08:45"). Tries, in order: an explicit 12-hour or 24-hour time
// expression (so "4pm", "4:00 PM", and "16:00" all correctly match an
// option shown as "16:00"; a bare hour like "7pm" matches any option in
// that hour), then a looser exact/substring digit match (so "the 08:45
// one" still matches "08:45" even without am/pm), then an ordinal/position
// word ("first", "second", "1", "2").
// Returns null if nothing in the message plausibly picks one option.
function matchTimeSelection(message: string, options: string[]): string | null {
  const parsed = parseTimeExpression(message);
  if (parsed) {
    const byExplicitTime = findMatchingTimeOption(parsed, options);
    if (byExplicitTime) return byExplicitTime;
  }

  const normalized = (s: string) => s.replace(/[^\d:]/g, "");
  const msgNormalized = normalized(message);
  const byTime = options.find((opt) => msgNormalized.includes(normalized(opt)));
  if (byTime) return byTime;

  const ordinalWords = ["first", "second", "third", "fourth", "fifth", "sixth"];
  const lower = message.toLowerCase();
  for (let i = 0; i < options.length; i++) {
    if (lower.includes(ordinalWords[i]) || lower.includes(`${i + 1}${i === 0 ? "st" : i === 1 ? "nd" : i === 2 ? "rd" : "th"}`)) {
      return options[i];
    }
    // Bare digit only when unambiguous — a lone "1"/"2" etc. surrounded by
    // word boundaries, not part of a longer number (which would more likely
    // be a mistyped time).
    if (new RegExp(`(?<!\\d)${i + 1}(?!\\d)`).test(message) && options.length <= 9) {
      return options[i];
    }
  }
  return null;
}

interface ShownFlightReferenceOutcome {
  // The single flight the message unambiguously resolved to, or null if
  // either nothing matched or more than one candidate remains (see
  // ambiguousCandidates in that case).
  matched: FlightOption | null;
  // Non-null only when more than one option could plausibly be meant —
  // their departure times, to ask the user to pick one via the same
  // pendingDepartureTimeOptions mechanism used elsewhere. Never silently
  // pick between tied/ambiguous candidates.
  ambiguousCandidates: string[] | null;
}

// Resolves a follow-up like "book the 10:50 one", "book the cheapest",
// "book that flight" against the Enugu Air options from the user's most
// recent search this session. Tries, in order: explicit time or ordinal/
// position (reusing matchTimeSelection), then "cheapest"/"lowest fare",
// then — only when nothing more specific matched — falls back to "the
// only option" (safe, no ambiguity) or "ask which one" (more than one
// option and nothing narrowed it down; never guess).
function resolveShownFlightReference(rawMessage: string, options: FlightOption[]): ShownFlightReferenceOutcome {
  const times = options.map((o) => o.departureTime).filter((t): t is string => !!t);

  const byTimeOrOrdinal = matchTimeSelection(rawMessage, times);
  if (byTimeOrOrdinal) {
    const match = options.find((o) => o.departureTime === byTimeOrOrdinal);
    if (match) return { matched: match, ambiguousCandidates: null };
  }

  if (/\bcheap|lowest fare|lowest price/i.test(rawMessage)) {
    const priced = options.filter((o) => o.fare != null);
    if (priced.length > 0) {
      const minFare = Math.min(...priced.map((o) => o.fare!));
      const cheapest = priced.filter((o) => o.fare === minFare);
      if (cheapest.length === 1) return { matched: cheapest[0], ambiguousCandidates: null };
      return { matched: null, ambiguousCandidates: cheapest.map((o) => o.departureTime).filter(Boolean) };
    }
  }

  if (options.length === 1) {
    return { matched: options[0], ambiguousCandidates: null };
  }
  if (options.length > 1) {
    return { matched: null, ambiguousCandidates: times };
  }
  return { matched: null, ambiguousCandidates: null };
}

interface LegFlightChoiceOutcome {
  // Non-null when the caller should respond with this instead of
  // proceeding — either an error/no-flights message, or an ambiguity
  // question (pendingOptions will be set in that case).
  reply: string | null;
  pendingOptions: string[] | null;
  // The resolved departure time when exactly one flight was found.
  time: string | null;
  // True when `reply` is set because the disambiguation CHECK itself
  // failed (not because the route/date genuinely has no flights) — the
  // caller leaves every other slot untouched so simply retrying resolves
  // it, rather than resetting the whole booking and making the user
  // re-supply everything they already gave.
  retryable: boolean;
}

// Turns a leg's flight-count into the right outcome: exactly one flight ->
// use it silently, zero -> tell the user, more than one -> try the
// departure time the user already stated in their booking request (if any)
// before asking. A search failure asks the user to retry rather than
// silently proceeding without a preference — confirmed live that "proceed
// blind" guarantees a confusing, wasted automation failure whenever the
// route genuinely does have multiple flights (the booking automation's own
// ambiguity guard has no preferredDepartureTime to work with and refuses
// to guess), which is strictly worse than a quick, honest "try again."
function resolveLegFlightChoice(
  search: FlightSearchResult & { error?: string },
  leg: "outbound" | "return",
  rawMessage: string
): LegFlightChoiceOutcome {
  if (search.error) {
    console.warn(`[travel-assistant] ${leg} disambiguation search failed, asking to retry: ${search.error}`);
    const legNote = leg === "return" ? " for the return leg" : "";
    // "Try again in a moment" is actively bad advice for this specific
    // failure — VarsFlightSearch.ts's date-navigation deadline says so
    // explicitly (see its "Couldn't finish checking... far enough out"
    // message) when a date is far enough out that retrying the exact same
    // request will just hit the exact same wall-clock ceiling again. Give
    // the honest, actionable version instead of the generic one for that
    // one case; every other failure keeps the original friendly retry ask.
    const tooFarOut = /far enough out that this one lookup ran out of time/i.test(search.error);
    return {
      reply: tooFarOut
        ? `That date${legNote} is far enough out that I couldn't finish checking it in one go. Could you give me a date a bit closer to today, or try again and I'll take another pass?`
        : `I'm having trouble checking available times${legNote} right now — mind trying again in a moment?`,
      pendingOptions: null,
      time: null,
      retryable: true,
    };
  }

  const times = search.options.map((o) => o.departureTime).filter((t): t is string => !!t);
  if (times.length === 0) {
    const legNote = leg === "return" ? " for the return leg" : "";
    return {
      reply: `I couldn't find any Enugu Air flights${legNote} for that route and date. Want to try a different date?`,
      pendingOptions: null,
      time: null,
      retryable: false,
    };
  }
  if (times.length === 1) {
    return { reply: null, pendingOptions: null, time: times[0], retryable: false };
  }

  // More than one flight — if the user's own booking request already named
  // an unambiguous departure time (12-hour or 24-hour), use it directly
  // instead of asking again. Only an explicit clock-time expression counts
  // here (see parseTimeExpression) — never an ordinal/bare digit, since
  // scanning those out of a free-text booking sentence (rather than a
  // direct reply to a shown list) would risk matching an unrelated number.
  const stated = parseTimeExpression(rawMessage);
  if (stated) {
    const match = findMatchingTimeOption(stated, times);
    if (match) return { reply: null, pendingOptions: null, time: match, retryable: false };
  }

  const legNote = leg === "return" ? "the return leg" : "your journey";
  return {
    reply: `I found multiple flights for ${legNote}.\nAvailable departure times are:\n${times.map((t, i) => `${i + 1}. ${t}`).join("\n")}\nWhich departure time would you prefer? Reply with the number or the time.`,
    pendingOptions: times,
    time: null,
    retryable: false,
  };
}

// Drives the Book-on-Hold conversation: gather route + passenger details over
// as many turns as needed, then create the job and hand its id back for the
// chat to poll. Enugu Air and ValueJet only for now — a named other carrier
// is declined rather than silently swapped.
async function handleBookOnHold(
  sessionId: string,
  sessionKey: string,
  slots: ConversationSlots,
  turn: AssistantTurn,
  rawMessage: string
): Promise<OrchestratorOutput> {
  mergeEntitiesIntoSlots(slots, turn, rawMessage);

  const named = resolveNamedAirline(slots.airline);
  if (named && !BOOKABLE_AIRLINE_KEYS.has(named)) {
    const reply = `Right now I can only place a Book-on-Hold with Enugu Air, United Nigeria, XeJet, Rano Air, or ValueJet — ${named} isn't wired up for holds yet. Want me to hold one of those instead?`;
    await ChatMemoryRepository.updateSlots(sessionId, slots);
    await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
    return { reply };
  }
  // Safe cast — BOOKABLE_AIRLINE_KEYS.has(named) was already checked above
  // (anything else returned early), so named can only be "ENUGU",
  // "VALUEJET", "UNITED", "XEJET", or "RANO" by this point.
  const bookingAirline = (named ?? "ENUGU") as "ENUGU" | "VALUEJET" | "UNITED" | "XEJET" | "RANO";
  const bookingAirlineLabel = AIRLINE_KEY_TO_DISPLAY_NAME[bookingAirline] ?? bookingAirline;

  // Passenger title/gender resolution — must happen (and block progress,
  // same as flight-time disambiguation below) BEFORE collectBookingGaps,
  // since that check doesn't look at title at all and would otherwise let
  // an unresolved/ambiguous title silently fall through to a hardcoded
  // "Mr" default at booking time.
  if (slots.pendingTitleConfirmation) {
    const resolved = matchTitleConfirmation(rawMessage);
    if (!resolved) {
      const reply = "Please confirm the passenger's preferred title or gender.";
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
    slots.passengerTitle = resolved;
    slots.passengerFirstName = slots.pendingTitleConfirmation.firstName;
    slots.pendingTitleConfirmation = null;
  } else {
    resolvePendingPassengerTitle(slots, turn.entities.passengerGenderGuess);
    if (slots.pendingTitleConfirmation) {
      const reply = "Please confirm the passenger's preferred title or gender.";
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
  }

  // Same title/gender resolution, but for any additional passengers on a
  // multi-passenger PNR — resolved one at a time (oldest first) so a
  // multi-passenger booking never piles up several clarifying questions in
  // a single turn.
  if (slots.pendingAdditionalTitleConfirmations?.length) {
    const [current, ...rest] = slots.pendingAdditionalTitleConfirmations;
    const resolved = matchTitleConfirmation(rawMessage);
    if (!resolved) {
      const reply = `Please confirm the preferred title or gender for ${current.firstName} ${current.lastName}.`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
    if (slots.additionalPassengers?.[current.index]) {
      slots.additionalPassengers[current.index].title = resolved;
    }
    slots.pendingAdditionalTitleConfirmations = rest.length ? rest : null;
    if (slots.pendingAdditionalTitleConfirmations) {
      const next = slots.pendingAdditionalTitleConfirmations[0];
      const reply = `Got it. And for ${next.firstName} ${next.lastName}?`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
  }

  // Same one-at-a-time resolution, for a child/infant additional passenger
  // whose date of birth is still missing — the airline portal's own form
  // requires it for that passenger type (see VarsBookOnHold.ts), so this
  // blocks progress the same way title confirmation does, resolved AFTER
  // any pending titles so the two questions never pile up together.
  if (slots.pendingAdditionalDateOfBirthConfirmations?.length) {
    const [current, ...rest] = slots.pendingAdditionalDateOfBirthConfirmations;
    const resolved = parseDateOfBirthReply(rawMessage);
    if (!resolved) {
      const reply = `What's ${current.firstName} ${current.lastName}'s date of birth (or age)?`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
    if (slots.additionalPassengers?.[current.index]) {
      slots.additionalPassengers[current.index].dateOfBirth = resolved;
    }
    slots.pendingAdditionalDateOfBirthConfirmations = rest.length ? rest : null;
    if (slots.pendingAdditionalDateOfBirthConfirmations) {
      const next = slots.pendingAdditionalDateOfBirthConfirmations[0];
      const reply = `Got it. And ${next.firstName} ${next.lastName}'s date of birth (or age)?`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
  }

  // If a previous turn asked which departure time the user wants, this
  // message is most likely answering that — try to resolve it before
  // falling through to the general gap-collection below (departure time
  // isn't one of collectBookingGaps' fields, so that check alone would
  // never notice we're still waiting on an answer here).
  if (slots.pendingDepartureTimeOptions && !slots.selectedDepartureTime) {
    const matched = matchTimeSelection(rawMessage, slots.pendingDepartureTimeOptions);
    if (!matched) {
      const reply = `I didn't catch which one — available departure times are:\n${slots.pendingDepartureTimeOptions.map((t, i) => `${i + 1}. ${t}`).join("\n")}\nReply with the number or the time.`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
    slots.selectedDepartureTime = matched;
    slots.pendingDepartureTimeOptions = null;
  }
  if (slots.isRoundTrip && slots.pendingReturnTimeOptions && !slots.selectedReturnTime) {
    const matched = matchTimeSelection(rawMessage, slots.pendingReturnTimeOptions);
    if (!matched) {
      const reply = `And for the return leg — available departure times are:\n${slots.pendingReturnTimeOptions.map((t, i) => `${i + 1}. ${t}`).join("\n")}\nReply with the number or the time.`;
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
      return { reply };
    }
    slots.selectedReturnTime = matched;
    slots.pendingReturnTimeOptions = null;
  }

  // No route/date at all — rather than immediately asking for them, check
  // whether this message is referencing a flight from the most recent
  // search shown this session ("book the 10:50 one", "book the cheapest",
  // "book that flight"). A plain search deliberately clears origin/
  // destination/date/airline (see resetRouteSlots) precisely so a later
  // unrelated message doesn't silently reuse a stale route — so this has
  // to pull the route from the SAVED SEARCH RECORD, not slots.
  if (!slots.origin && !slots.destination && !slots.date) {
    const recent = await FlightSearchHistoryRepository.getRecentForSession(sessionId, 1);
    const record = recent[0];
    // Only treat this as "referencing what I just showed you" if that
    // search genuinely happened moments ago — a long-lived session could
    // have a search from hours or days back as its "most recent" one, and
    // a vague new booking request ("I want to book a flight") shouldn't
    // get silently hijacked into disambiguating against a stale list the
    // user has long forgotten about.
    const isRecent = record ? Date.now() - record.createdAt.getTime() < 15 * 60 * 1000 : false;
    if (record && isRecent) {
      const results = record.resultsJson as unknown as FlightSearchResult;
      // Scoped to airlines Book-on-Hold can actually place a hold with —
      // a shown United/Rano/XeJet option can never actually be held right
      // now, so resolving a reference to one of those would just be
      // setting the user up for the "not wired up yet" message moments
      // later instead of now.
      const bookableDisplayNames = new Set(Object.values(AIRLINE_KEY_TO_DISPLAY_NAME));
      const bookableOptions = results.options.filter((o) => bookableDisplayNames.has(o.airline));
      if (bookableOptions.length > 0) {
        const outcome = resolveShownFlightReference(rawMessage, bookableOptions);
        if (outcome.matched || outcome.ambiguousCandidates) {
          // The matched (or first ambiguous) option's own airline field
          // tells us which carrier this reference actually resolved to —
          // never assumed, since a shown search can mix both bookable
          // airlines' results together.
          const resolvedDisplayName = (outcome.matched ?? bookableOptions[0]).airline;
          const resolvedKey = Object.entries(AIRLINE_KEY_TO_DISPLAY_NAME).find(([, label]) => label === resolvedDisplayName)?.[0] ?? "ENUGU";
          slots.airline = resolvedKey;
          slots.origin = record.origin;
          slots.destination = record.destination;
          slots.date = record.date;
          if (outcome.matched) {
            slots.selectedDepartureTime = outcome.matched.departureTime;
          } else {
            const reply = `I found more than one ${resolvedDisplayName} option from that search — which one?\n${outcome.ambiguousCandidates!.map((t, i) => `${i + 1}. ${t}`).join("\n")}\nReply with the number or the time.`;
            slots.pendingDepartureTimeOptions = outcome.ambiguousCandidates!;
            await ChatMemoryRepository.updateSlots(sessionId, slots);
            await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
            return { reply };
          }
        }
        // No match at all falls through to the normal clarifying question
        // below — the reference didn't resolve to anything, so asking for
        // the route plainly is the right fallback, same as if there'd been
        // no prior search to check.
      }
    }
  }

  const gaps = collectBookingGaps(slots);
  if (gaps.length > 0) {
    const reply = buildBookingClarifyingQuestion(gaps);
    await ChatMemoryRepository.updateSlots(sessionId, slots);
    await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
    return { reply };
  }

  if (!BASE_URL || !API_KEY) {
    const reply = "The booking service isn't configured yet — ask an admin to check CONNECTOR_SERVICE_URL.";
    await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
    return { reply };
  }

  // Every route/date/passenger slot is filled, but we don't yet know which
  // specific flight to book on each leg — check before triggering the
  // multi-minute automation, rather than letting it silently pick whatever
  // panel happens to be first. Uses the same public search connector-service
  // already exposes for regular flight-search chat queries (callSearch,
  // below) — no separate mechanism needed for this.
  if (!slots.selectedDepartureTime) {
    const outbound = await callSearchWithRetry(bookingAirline, slots.origin!, slots.destination!, slots.date!);
    const outcome = resolveLegFlightChoice(outbound, "outbound", rawMessage);
    if (outcome.reply) {
      if (outcome.pendingOptions) slots.pendingDepartureTimeOptions = outcome.pendingOptions;
      // retryable: leave every slot untouched so a plain "try again" simply
      // re-runs this same check next turn — resetting here would make the
      // user re-supply route/passenger details over a transient hiccup.
      else if (!outcome.retryable) resetBookingSlots(slots);
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", outcome.reply);
      return { reply: outcome.reply };
    }
    if (outcome.time) slots.selectedDepartureTime = outcome.time;
  }
  if (slots.isRoundTrip && !slots.selectedReturnTime) {
    const inbound = await callSearchWithRetry(bookingAirline, slots.destination!, slots.origin!, slots.returnDate!);
    const outcome = resolveLegFlightChoice(inbound, "return", rawMessage);
    if (outcome.reply) {
      if (outcome.pendingOptions) slots.pendingReturnTimeOptions = outcome.pendingOptions;
      else if (!outcome.retryable) resetBookingSlots(slots);
      await ChatMemoryRepository.updateSlots(sessionId, slots);
      await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", outcome.reply);
      return { reply: outcome.reply };
    }
    if (outcome.time) slots.selectedReturnTime = outcome.time;
  }

  const result = await startBookOnHold({
    airline: bookingAirline,
    sessionKey,
    origin: slots.origin!,
    destination: slots.destination!,
    departureDate: slots.date!,
    returnDate: slots.isRoundTrip ? slots.returnDate : null,
    title: slots.passengerTitle ?? "Mr",
    firstName: slots.passengerFirstName!,
    lastName: slots.passengerLastName!,
    phone: normalizePhone(slots.passengerPhone!)!, // validated non-null by collectBookingGaps
    email: slots.passengerEmail!,
    preferredDepartureTime: slots.selectedDepartureTime,
    preferredReturnTime: slots.selectedReturnTime,
    cabinClass: slots.cabinClass === "PREMIUM" ? "PREMIUM" : "ECONOMY",
    additionalPassengers: slots.additionalPassengers?.map((p) => ({
      type: p.type,
      title: p.title ?? (p.type === "CHILD" ? "Mstr" : "Mr"),
      firstName: p.firstName,
      lastName: p.lastName,
      dateOfBirth: p.dateOfBirth ?? undefined,
    })),
    createdBy: sessionKey,
  });

  // Clear route + passenger slots so the next hold or search starts clean,
  // whether or not the trigger succeeded (a retry re-gathers details).
  resetBookingSlots(slots);
  await ChatMemoryRepository.updateSlots(sessionId, slots);

  if (result.status === "FAILED") {
    const reply = `I couldn't start the ${bookingAirlineLabel} hold just now — mind trying again in a moment? Please tell Muhammed the reason, and he'll fix it: "${result.error ?? "unknown error"}"`;
    await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
    return { reply };
  }

  // Deliberately just "Copy" — per explicit product direction, this is the
  // acknowledgement that a booking request was received and IS now being
  // processed (the typing indicator covers the rest of the wait; the real
  // outcome — PNR, amount, etc. — arrives as its own follow-up message once
  // the job finishes). Generated here (not a client-side pre-check) so it
  // fires reliably even when the message never uses an explicit trigger
  // word like "book"/"hold" — the LLM already confirmed this IS a genuine
  // booking by the time this line runs.
  const reply = "Copy";
  await ChatMemoryRepository.appendMessage(sessionId, "ASSISTANT", reply);
  return { reply, bookingJobId: result.jobId };
}

/** "Air Peace", "Air Peace and Ibom Air", "Air Peace, Ibom Air and Aero Contractors". */
function joinNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
