import { whileBusy, isLoginBusy } from "../../src/modules/travel-assistant/booking/airpeace/busyLogins";
import "dotenv/config";
import express from "express";
import { requireInternalApiKey } from "./auth";
import { startScheduler } from "./scheduler";
import { startAuctionAlerts } from "./auctionAlerts";
import cron from "node-cron";
import { runSync, testConnection } from "../../src/modules/airline-connectors/services/SyncService";
import { AirlineWalletRepository } from "../../src/modules/airline-connectors/storage/AirlineWalletRepository";
import { ConnectorRegistry } from "../../src/modules/airline-connectors/services/ConnectorRegistry";
import type { AirlineKey } from "../../src/modules/airline-connectors/core/types";
import { searchEnuguAirFlights } from "../../src/modules/travel-assistant/search/enugu/EnuguAirSearch";
import { searchUnitedNigeriaFlights } from "../../src/modules/travel-assistant/search/united/UnitedNigeriaSearch";
import { searchXeJetFlights } from "../../src/modules/travel-assistant/search/xejet/XeJetSearch";
import { searchRanoAirFlights } from "../../src/modules/travel-assistant/search/rano/RanoAirSearch";
import { searchValueJetFlights } from "../../src/modules/travel-assistant/search/valuejet/ValueJetSearch";
import { searchTravelportForAssistant } from "./travelport/travelportAdapter";
import { searchTravelAtalForAssistant } from "./travelatal/travelatalAdapter";
import { aeroFinalFare, airPeaceSearcher, airPeaceFinalFare, arikFinalFare, flyBroSearcher, flyBroRouteCheck, ibomFinalFare } from "./flybro/FlyBroSearch";
import { craneAgentFirst } from "../../src/modules/travel-assistant/search/airpeace/AirPeaceAgentSearch";
import { takeSignInAlert } from "../../src/modules/travel-assistant/booking/airpeace/sessionStore";
import { CRANE_AIRLINES, CRANE_PORTALS, isCraneAirline, type CraneAirline } from "../../src/modules/travel-assistant/booking/crane/cranePortals";
import { inTurn } from "../../src/modules/travel-assistant/search/airpeace/AirPeaceAgentSearch";
import { createHash } from "crypto";
import { finishCraneChange, rescheduleCraneTicket } from "../../src/modules/travel-assistant/booking/crane/CraneReschedule";
import { fetchCraneBalance, fetchCraneMcoFile } from "../../src/modules/sales-reporting/fetch/craneMcoFile";
import { fetchOverlandBalance } from "../../src/modules/sales-reporting/fetch/overlandBalance";
import { refusedLogin, storedSignIn, takeRefusedLogins } from "../../src/modules/travel-assistant/booking/airpeace/sessionStore";
import { generateReport } from "../../src/modules/sales-reporting/reporting/ReportGenerator";
import { staffSection } from "../../src/modules/sales-reporting/reporting/staffSection";
import { checkExactFileDuplicate } from "../../src/modules/sales-reporting/services/DuplicateCheckService";
import { postDailyUsage } from "../../src/modules/travel-assistant/ai/aiUsage";
import { prisma as reportsDb } from "../../src/modules/airline-connectors/storage/prismaClient";
import { bookEnuguAirOnHold } from "../../src/modules/travel-assistant/booking/enugu/EnuguBookOnHold";
import { bookUnitedNigeriaOnHold, bookUnitedUsfOnHold } from "../../src/modules/travel-assistant/booking/united/UnitedBookOnHold";
import { bookRanoAirOnHold } from "../../src/modules/travel-assistant/booking/rano/RanoBookOnHold";
import { bookXeJetOnHold } from "../../src/modules/travel-assistant/booking/xejet/XeJetBookOnHold";
import { readCranePnr } from "../../src/modules/travel-assistant/booking/crane/CranePnrRead";
import { readVarsPnr } from "../../src/modules/travel-assistant/booking/vars-platform/VarsPnrRead";
import { finishVarsChange, rescheduleVarsTicket, VARS_PORTALS } from "../../src/modules/travel-assistant/booking/vars-platform/VarsReschedule";
import { parseRescheduleText } from "../../src/modules/booking-desk/rescheduleRequest";
import { parseFlightQuery } from "../../src/modules/travel-assistant/parser/parseFlightQuery";
import { quoteVarsWithLogin, quoteLines, noPromo } from "../../src/modules/travel-assistant/booking/vars-platform/VarsQuote";
import { forgetSessionsOf } from "../../src/modules/travel-assistant/booking/vars-platform/VarsBookOnHold";
import { openValueJetTicket } from "../../src/modules/travel-assistant/booking/valuejet/ValueJetOpenTicket";
import { bookValueJetViaTerminal } from "../../src/modules/travel-assistant/booking/valuejet/ValueJetTerminalBookOnHold";
import { bookAirPeaceOnHold, bookCraneOnHold } from "../../src/modules/travel-assistant/booking/airpeace/AirPeaceBookOnHold";
import { BookingJobRepository } from "../../src/modules/travel-assistant/storage/BookingJobRepository";
import { categorizeBookingError } from "../../src/modules/travel-assistant/booking/categorizeBookingError";
import { decryptSecret } from "../../src/modules/airline-connectors/services/CredentialService";
import { UserCredentialRepository } from "../../src/modules/airline-connectors/storage/UserCredentialRepository";
import { UserAirlineAccountPreferenceRepository } from "../../src/modules/travel-assistant/storage/UserAirlineAccountPreferenceRepository";
import { createHoldGate } from "../../src/modules/travel-assistant/booking/holdGate";
import { PAY_NOW_AIRLINES, payFailure, payNowOf } from "../../src/modules/travel-assistant/booking/vars-platform/payNow";
import { leadChildOf } from "../../src/modules/travel-assistant/booking/leadChild";
import { BookingCancelledError } from "../../src/modules/travel-assistant/booking/BookingCancelledError";
import type { FlightSearchQuery, FlightSearchResult } from "../../src/modules/travel-assistant/core/types";
import { AirlineWorkerPool, loadAccountsFromEnv, type AirlineAccount } from "./AirlineWorkerPool";
import { defaultFirst, defaultLoginUser, forQuotes } from "../../src/modules/travel-assistant/booking/airpeace/defaultLogin";
import { canCheckLogin, checkSavedLogin } from "./checkSavedLogin";
import { toStaffLoginAirline } from "../../src/modules/staff/airlineNames";
import { AirlineWorkerSlotRepository } from "../../src/modules/travel-assistant/storage/AirlineWorkerSlotRepository";
import type { BookingJob } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { overlandSearcher } from "../../src/modules/travel-assistant/booking/overland/overlandQuote";
import { warmVarsBrowser } from "../../src/modules/travel-assistant/search/vars-platform/VarsFlightSearch";
import { warmCraneBrowser } from "../../src/modules/travel-assistant/search/airpeace/AirPeaceAgentSearch";
import { offShiftUsers, setOffShift } from "../../src/modules/travel-assistant/booking/offShift";
import { browserQueueStats, containerMemory } from "../../src/modules/travel-assistant/search/browserSlots";

// A staff member's saved login for a Crane airline (airline connector page):
// the most recently saved one whose password the portal hasn't refused
// (TDIS, 2026-12-22); the airline's default login before any (defaultLogin.ts). Never logged.
async function craneLogin(airline: CraneAirline): Promise<{ username: string; password: string } | null> {
  const creds = (await UserCredentialRepository.listByAirline(airline)).filter((c) => c.encryptedUsername && c.encryptedPassword);
  for (const c of defaultFirst(creds.sort((a, b) => +b.updatedAt - +a.updatedAt), await defaultLoginUser(airline))) {
    const login = { username: decryptSecret(c.encryptedUsername), password: decryptSecret(c.encryptedPassword) };
    if (!(await refusedLogin(airline, login.username).catch(() => null))) return login;
  }
  return null;
}

/** Quotes FlyBro has no price for: the logins nobody is using, those of staff who signed out first. */
const freeCraneLogins = async (airline: CraneAirline) =>
  forQuotes(await loginsInOrder(airline), await defaultLoginUser(airline)).map((l) => ({ ...l.login, off: l.off }));

const TRAVEL_ASSISTANT_SEARCHERS: Record<string, (query: FlightSearchQuery) => Promise<FlightSearchResult>> = {
  ENUGU: searchEnuguAirFlights,
  UNITED: searchUnitedNigeriaFlights,
  XEJET: searchXeJetFlights,
  RANO: searchRanoAirFlights,
  VALUEJET: searchValueJetFlights,
  // Overland: FlyBro only knows the routes it flies. A WhatsApp quote then reads
  // the fares on Overland's own site, in the visible Edge window of the TDIS
  // office computer (scripts/overland-helper.ts), with a free login.
  OVERLAND: overlandSearcher(flyBroRouteCheck("OVERLAND")),
  TRAVELPORT: searchTravelportForAssistant, // kept registered but no longer selected for international routes — see looksInternational() in ConversationOrchestrator.ts
  TRAVELATAL: searchTravelAtalForAssistant,
  // International quotes: TravelAtal again (TDIS, 2026-12-19; Google Flights
  // stopped giving the bot any fares). The key keeps its old name.
  // GoogleFlightsSearch.ts and DuffelSearch.ts stay, unused, for later.
  GOOGLEFLIGHTS: searchTravelAtalForAssistant,
  // Air Peace, Aero, Arik, Ibom: TDIS's own agent portals in Edge, signed in
  // with a staff member's saved login; FlyBro when the portal can't be used.
  AIRPEACE: craneAgentFirst("AIRPEACE", airPeaceSearcher(), airPeaceFinalFare, craneLogin, undefined, freeCraneLogins),
  AERO: craneAgentFirst("AERO", flyBroSearcher("AERO"), aeroFinalFare, craneLogin, undefined, freeCraneLogins),
  ARIK: craneAgentFirst("ARIK", flyBroSearcher("ARIK"), arikFinalFare, craneLogin, undefined, freeCraneLogins),
  IBOM: craneAgentFirst("IBOM", flyBroSearcher("IBOM"), ibomFinalFare, craneLogin, undefined, freeCraneLogins),
};

// Short-lived, in-memory, single-process cache — fine for this workload
// (one connector-service instance, no horizontal scaling) and cheap
// insurance against the same route+date getting searched twice in close
// succession (round-trip legs, a user re-asking, retries).
const SEARCH_CACHE_TTL_MS = 3 * 60 * 1000;
const searchCache = new Map<string, { result: FlightSearchResult; expiresAt: number }>();
const inFlightSearches = new Map<string, Promise<FlightSearchResult>>();
// Expired results are dropped every minute; at peak the cache otherwise
// keeps every route ever searched in memory.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of searchCache) if (v.expiresAt <= now) searchCache.delete(k);
}, 60_000).unref();

// Changes on every start, so the bot can tell this service restarted.
const BOOT_ID = randomUUID();
const STARTED_AT = new Date().toISOString();

function cacheKey(airline: string, origin: string, destination: string, date: string): string {
  return `${airline}:${origin}:${destination}:${date}`;
}

const app = express();
app.use(express.json());

// build marker bumped whenever this file changes — used to confirm a Railway
// deploy actually picked up the latest code, since this service deploys
// separately from the Vercel app and has no other visible version signal.
app.get("/internal/health", (_req, res) => res.json({ ok: true, build: "job-based-book-hold-v2" }));

// Load figures for the bot's alerts (no secrets): restart id, container
// memory, browser queue and cache size.
app.get("/internal/stats", (_req, res) =>
  res.json({
    bootId: BOOT_ID,
    startedAt: STARTED_AT,
    memory: containerMemory(),
    browserQueue: browserQueueStats(),
    cachedSearches: searchCache.size,
    runningSearches: inFlightSearches.size,
  })
);

app.get("/internal/whatismyip", requireInternalApiKey, async (_req, res) => {
  try {
    const r = await fetch("https://api.ipify.org?format=json");
    const data = await r.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.use(requireInternalApiKey);

function assertKnownAirline(airline: string, res: express.Response): airline is AirlineKey {
  if (!ConnectorRegistry.isImplemented(airline)) {
    res.status(404).json({
      error: `"${airline}" is not an implemented connector (Category B airlines aren't built yet - see connectors/README.md)`,
    });
    return false;
  }
  return true;
}

app.post("/internal/connectors/:airline/sync", async (req, res) => {
  const airline = req.params.airline.toUpperCase();
  if (!assertKnownAirline(airline, res)) return;

  const trigger = req.body?.trigger === "SCHEDULED" ? "SCHEDULED" : "MANUAL";
  console.log(`[sync] starting ${trigger} sync for ${airline}`);

  res.status(202).json({ accepted: true, airline, trigger, message: "Sync started" });

  runSync(airline, trigger)
    .then((result) => {
      console.log(`[sync] result for ${airline}:`, JSON.stringify(result));
    })
    .catch((err) => {
      console.error(`[sync] uncaught error for ${airline}:`, err);
    });
});

app.post("/internal/connectors/:airline/test", async (req, res) => {
  const airline = req.params.airline.toUpperCase();
  if (!assertKnownAirline(airline, res)) return;

  console.log(`[test] starting connection test for ${airline}`);
  try {
    const result = await testConnection(airline);
    console.log(`[test] result for ${airline}:`, JSON.stringify(result));
    res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    console.error(`[test] uncaught error for ${airline}:`, err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/internal/connectors/:airline/status", async (req, res) => {
  const airline = req.params.airline.toUpperCase();
  if (!assertKnownAirline(airline, res)) return;

  const [wallet, settings] = await Promise.all([
    AirlineWalletRepository.getWallet(airline),
    AirlineWalletRepository.getSettings(airline),
  ]);
  res.json({ wallet, settings });
});

app.get("/internal/connectors/:airline/history", async (req, res) => {
  const airline = req.params.airline.toUpperCase();
  if (!assertKnownAirline(airline, res)) return;

  const limit = Math.min(200, Number(req.query.limit) || 50);
  const history = await AirlineWalletRepository.getHistory(airline, limit);
  res.json({ history });
});

app.post("/internal/travel-assistant/search", async (req, res) => {
  const { origin, destination, date, airline } = req.body || {};
  const purpose: FlightSearchQuery["purpose"] = ["booking", "watch", "portal"].includes(req.body?.purpose) ? req.body.purpose : undefined;
  const cabins: string[] | undefined = Array.isArray(req.body?.cabins)
    ? req.body.cabins.filter((c: unknown): c is string => typeof c === "string")
    : undefined;
  // International search only: the customer's message (named airlines stay in the quote).
  const airlineHint: string | undefined =
    typeof req.body?.airlineHint === "string" && req.body.airlineHint.trim() ? req.body.airlineHint.slice(0, 300) : undefined;
  if (!origin || !destination || !date) {
    res.status(400).json({ error: "origin, destination, and date are all required", stage: "VALIDATION" });
    return;
  }

  const airlineKey = (airline || "ENUGU").toUpperCase();
  const search = TRAVEL_ASSISTANT_SEARCHERS[airlineKey];
  if (!search) {
    res
      .status(404)
      .json({ error: `"${airlineKey}" has no travel-assistant search implemented`, stage: "VALIDATION" });
    return;
  }

  // Only Google Flights (international) reads the customer's message, so
  // only its key includes it. Every other airline's results are shared by
  // everyone asking for the same route and date (they were keyed on the
  // whole message before, so two groups never shared a search).
  const hintKey = airlineKey === "GOOGLEFLIGHTS" && airlineHint ? `:${airlineHint.toLowerCase().replace(/\s+/g, " ").trim()}` : "";
  const key = cacheKey(airlineKey, origin, destination, date) + (cabins?.length ? `:${[...cabins].sort().join("+")}` : "") + hintKey + (purpose ? `:${purpose}` : "");
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    console.log(`[travel-assistant] cache HIT ${key}`);
    res.json({ ...cached.result, cacheHit: true });
    return;
  }

  const startedAt = Date.now();
  // The same search already running (another group, the same moment): wait
  // for it instead of opening a second browser tab.
  let running = inFlightSearches.get(key);
  if (running) {
    console.log(`[travel-assistant] search JOIN ${key}`);
  } else {
    console.log(`[travel-assistant] search START ${key}`);
    running = search({ origin, destination, date, cabins, airlineHint, ...(purpose ? { purpose } : {}) }).then((result) => {
      searchCache.set(key, { result, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
      return result;
    });
    const mine = running;
    inFlightSearches.set(key, mine);
    mine.then(
      () => inFlightSearches.delete(key),
      () => inFlightSearches.delete(key)
    );
  }

  try {
    const result = await running;
    const durationMs = Date.now() - startedAt;
    console.log(`[travel-assistant] search OK ${key} in ${durationMs}ms, ${result.options.length} option(s)`);
    res.json({ ...result, durationMs });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[travel-assistant] search FAILED ${key} after ${durationMs}ms:`, message);
    res.status(502).json({ error: message, stage: "PLAYWRIGHT_SEARCH", airline: airlineKey, durationMs });
  }
});

// Account LABELS only (never usernames/passwords) for one airline's worker
// pool — the /settings command (handleSettingsCommand.ts, Next.js side)
// calls this because it has no other way to know what's configured: the
// <AIRLINE>_BOOKING_ACCOUNTS env vars only exist on this Railway service,
// by design (never duplicated into Vercel). An airline with no configured
// env var reports a single implicit "admin" account (whatever the
// DB-stored admin credential resolves to at booking time) — that's exactly
// what AirlineWorkerPool falls back to as well, so this stays consistent
// with what actually gets used.
app.get("/internal/travel-assistant/accounts/:airline", (req, res) => {
  const airline = req.params.airline.toUpperCase();
  const accounts = loadAccountsFromEnv(airline as Parameters<typeof loadAccountsFromEnv>[0]);
  res.json({ labels: accounts ? accounts.map((a) => a.label) : ["admin"] });
});

/**
 * Future Fare (TDIS, 2026-12-22): the desk keeps the class to book ("Y" or
 * "J") on the job's one journey entry (no new database column); a multi-city
 * job has two or more entries and none of this.
 */
export function futureFareClass(legs: unknown): { fareClass?: string } {
  if (!Array.isArray(legs) || legs.length !== 1) return {};
  const c = (legs[0] as { fareClass?: unknown } | null)?.fareClass;
  return typeof c === "string" && /^[A-Z]$/.test(c) ? { fareClass: c } : {};
}

/** "rebook" on the airlines that keep the PNR: the expired booking the flight goes back on (kept like Future Fare's class). */
export function rebookPnrOf(legs: unknown): { rebookPnr?: string } {
  if (!Array.isArray(legs) || legs.length !== 1) return {};
  const leg = legs[0] as { rebookOf?: unknown; samePnr?: unknown } | null;
  return leg?.samePnr === true && typeof leg.rebookOf === "string" && /^[A-Z0-9]{5,8}$/.test(leg.rebookOf) ? { rebookPnr: leg.rebookOf } : {};
}

const BOOK_ON_HOLD_HANDLERS: Record<string, typeof bookEnuguAirOnHold> = {
  ENUGU: bookEnuguAirOnHold,
  UNITED: bookUnitedNigeriaOnHold,
  UNITED_USF: bookUnitedUsfOnHold,
  RANO: bookRanoAirOnHold,
  XEJET: bookXeJetOnHold,
  VALUEJET: bookValueJetViaTerminal,
  // Air Peace's agent portal in Edge (TDIS, 2026-12-21); adults, one-way.
  AIRPEACE: bookAirPeaceOnHold,
  // Same Crane portal as Air Peace (TDIS, 2026-12-21).
  AERO: bookCraneOnHold("AERO"),
  IBOM: bookCraneOnHold("IBOM"),
  ARIK: bookCraneOnHold("ARIK"),
};

// Fare classband names are airline-specific and not guessable — using the
// wrong airline's names could silently select an unintended (and more
// expensive) fare. An airline with no entry here fails clearly before any
// automation runs, rather than falling back to another airline's names.
//
// UNITED confirmed via live DOM inspection of a real logged-in session
// (2026-07-26): "Economy Promo" and "Economy Saver" both genuinely exist
// as classband names on United Nigeria's fare page too — same white-label
// VARS platform, apparently the same standard fare-tier naming. The
// classband-panel *click mechanism* differs from Enugu's though (see
// VarsBookOnHold.ts's selectCheapestFare) — that part is now handled, but
// the actual final submission (payment -> PNR -> Manage My Booking
// verification) has not yet been run end-to-end for United, only up to
// and including the payment page's field/radio structure.
const FARE_CLASS_PREFERENCE: Partial<Record<string, [string, string]>> = {
  ENUGU: ["Economy Promo", "Economy Saver"],
  UNITED: ["Economy Promo", "Economy Saver"],
  UNITED_USF: ["Economy Promo", "Economy Saver"],
  // Not independently confirmed for XeJet's own deployment specifically —
  // reusing the pair verified live for Enugu/United since all three share
  // the exact same white-label VARS platform and, so far, identical
  // standard fare-tier naming. If XeJet's real classband names differ,
  // selectCheapestFare's own diagnostic (dumps every classband actually on
  // the page) will surface that from the next live attempt rather than
  // silently booking the wrong fare.
  XEJET: ["Economy Promo", "Economy Saver"],
  // Rano Air only offers a single "Economy" classband per flight (confirmed
  // via live search across every ABV destination) — no Promo/Saver split.
  RANO: ["Economy", "Economy"],
  // Unused placeholder — ValueJetBookOnHold.ts runs on KIU, not VARS, and
  // picks its class by its own fixed price-priority algorithm (letter
  // codes like J/C/W/D, not a configured named-classband pair). This
  // entry exists only so the generic "no verified fare names configured"
  // gate below doesn't block VALUEJET bookings before they even start.
  VALUEJET: ["", ""],
  // Unused too: AirPeaceBookOnHold.ts picks the cheapest class letter with seats.
  AIRPEACE: ["", ""],
  AERO: ["", ""],
  IBOM: ["", ""],
  ARIK: ["", ""],
};

// Actually runs the automation for one job and records the outcome — shared
// by the direct (immediate, unqueued) path and every airline pool's runJob
// callback, so both go through identical markRunning/markSuccess/
// markFailed/markCancelled handling. Each Playwright milestone is
// written to the job row (see holdGate.ts), for the chat pollers' live
// progress and for "is it too late to cancel?".
async function executeBookingAutomation(
  job: BookingJob,
  handler: typeof bookEnuguAirOnHold,
  credentials: { username: string; password: string },
  fareClassPreference: [string, string],
  // True for every pool-managed job (see AirlineWorkerPool's runJob
  // callback below) — a pooled booking never reuses a cached/reused
  // session. Ignored by handlers that don't accept it (ValueJet has no
  // session cache to bypass in the first place).
  forceFreshLogin?: boolean
): Promise<void> {
  const jobId = job.id;
  if (!(await BookingJobRepository.markRunning(jobId))) {
    console.log(`[book-hold] job=${jobId} not started: cancelled while it was waiting`);
    return;
  }
  const startedAt = Date.now();
  // Approved in the control room: bought, not held (see payNow.ts).
  const payNow = PAY_NOW_AIRLINES.has(job.airline) ? payNowOf(job.legs) : null;

  // Best-effort CANCEL/RESET/ABORT/STOP support — a live status re-check,
  // not a locally-cached flag, since the cancel could come from a
  // different connector-service process (or Next.js writing straight to
  // Postgres) than the one running this automation. Threaded into the
  // handler and checked right after every existing stage checkpoint (see
  // bookVarsPlatformOnHold/bookValueJetOnHold's own reportStage) — never
  // mid-Playwright-action, since there's no safe place to interrupt one.
  const isCancelled = async () => {
    const live = await BookingJobRepository.findById(jobId).catch(() => null);
    return live?.status === "CANCELLED";
  };
  const gate = createHoldGate(jobId, {
    advance: (id, stage) => BookingJobRepository.advance(id, stage),
    isCancelled: async (id) => (await BookingJobRepository.findById(id))?.status === "CANCELLED",
  });

  try {
    const result = await handler(
      credentials,
      {
        origin: job.origin,
        destination: job.destination,
        departureDate: job.departureDate,
        returnDate: job.returnDate ?? undefined,
        fareClassPreference,
        cabinClass: job.cabinClass,
        ...(job.returnCabinClass ? { returnCabinClass: job.returnCabinClass } : {}),
        ...futureFareClass(job.legs),
        ...rebookPnrOf(job.legs),
        ...(Array.isArray(job.legs) && job.legs.length > 1 ? { legs: job.legs as { origin: string; destination: string; date: string; time: string | null }[] } : {}),
        preferredDepartureTime: job.preferredDepartureTime ?? undefined,
        preferredReturnTime: job.preferredReturnTime ?? undefined,
        passenger: {
          title: job.title,
          firstName: job.firstName,
          lastName: job.lastName,
          mobileNumber: job.phone ?? "",
          email: job.email ?? "",
          ...leadChildOf(job.legs),
        },
        additionalPassengers: Array.isArray(job.additionalPassengers)
          ? (job.additionalPassengers as { type?: "ADULT" | "CHILD" | "INFANT"; title: string; firstName: string; lastName: string; dateOfBirth?: string }[])
          : undefined,
        ...(payNow ? { payNow } : {}),
        splitForPrice: !payNow && (job.createdBy?.startsWith("booking-desk:") ?? false),
        receivedFrom: job.createdBy?.startsWith("booking-desk:") ? job.createdBy.slice("booking-desk:".length) : undefined,
      },
      gate.onStage,
      forceFreshLogin,
      gate.isCancelled
    );
    const durationMs = Date.now() - startedAt;

    // The automation ran all the way to a real result in the narrow window
    // AFTER its last stage checkpoint's cancellation check but before this
    // line — meaning a hold may already exist on the airline's own portal
    // that a cancel can no longer prevent. Never silently report this as
    // an ordinary SUCCESS: record what actually happened (PNR included, if
    // any) under the CANCELLED status so staff can see a possible orphaned
    // hold needing manual review, instead of the job just vanishing from
    // view or misreporting as successful.
    if (await isCancelled()) {
      console.warn(`[book-hold] job=${jobId} completed AFTER being cancelled — recording result under CANCELLED, pnr=${result.pnr ?? "(none)"}`);
      await BookingJobRepository.recordCancelledButCompleted(jobId, {
        pnr: result.pnr,
        holdExpiresAt: result.holdExpiresAt,
        totalPayable: result.totalPayable,
        currency: result.currency,
        screenshot: result.screenshot,
        durationMs,
      });
      return;
    }

    // A confirmation page with no parseable PNR is a soft failure — the
    // hold may not have gone through — so treat a null PNR as FAILED rather
    // than reporting a success the staff can't act on. VALUEJET is a
    // narrower exception: CORRECTED (2026-08-08) — it does generate a real
    // reference code on save (confirmed live via screen recording, e.g.
    // "JLTWRI"), and ValueJetBookOnHold.ts now attempts to capture it, but
    // that capture is best-effort against an unconfirmed selector — a
    // capture miss on an otherwise-successful save must not be reported as
    // a failed booking, so a null pnr here still isn't treated as fatal.
    if (!result.pnr && job.airline !== "VALUEJET") {
      console.error(`[book-hold] job=${jobId} finished with no PNR after ${durationMs}ms`);
      await BookingJobRepository.markFailed(jobId, "UNKNOWN", "Completed the flow but no PNR was found on the confirmation page", durationMs);
      return;
    }
    console.log(`[book-hold] job=${jobId} SUCCESS pnr=${result.pnr ?? "(none — reservation saved, not yet ticketed)"} in ${durationMs}ms`);
    await BookingJobRepository.markSuccess(jobId, {
      pnr: result.pnr,
      holdExpiresAt: result.holdExpiresAt,
      totalPayable: result.totalPayable,
      currency: result.currency,
      screenshot: result.screenshot,
      durationMs,
    });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    // Expected control flow, not a real failure — the job row is already
    // CANCELLED (that's what made isCancelled() true and triggered this
    // throw); must be checked BEFORE markFailed below, or a legitimate
    // cancel would get silently overwritten back to FAILED.
    if (err instanceof BookingCancelledError) {
      console.log(`[book-hold] job=${jobId} stopped after ${durationMs}ms: ${err.message}`);
      return;
    }
    const said = err instanceof Error ? err.message : String(err);
    const message = payNow ? payFailure(said, payNow) : said;
    console.error(`[book-hold] job=${jobId} FAILED after ${durationMs}ms:`, message);
    await BookingJobRepository.markFailed(jobId, categorizeBookingError(message), message, durationMs).catch((e) => {
      console.error(`[book-hold] job=${jobId} could not record failure:`, e);
    });
  }
}

// Lazily-initialized, one singleton PER AIRLINE — built the first time that
// airline's admin-credential booking is submitted. Prefers the explicitly
// configured multi-account pool (<AIRLINE>_BOOKING_ACCOUNTS); when that's
// absent, falls back to a pool of exactly one worker wrapping the single
// stored admin credential (AirlineWalletRepository) — same credential
// source as before this feature, just now serialized through a queue
// instead of running with no concurrency control at all, which was the
// actual bug this generalizes Enugu's original fix to close for every
// bookable airline, not just Enugu.
const airlinePoolPromises = new Map<string, Promise<AirlineWorkerPool>>();

/** The office's backup login as saved now: the pool lives until a restart, and once kept a changed password's old value. */
async function officeLogin(airline: AirlineKey): Promise<AirlineAccount> {
  const settings = await AirlineWalletRepository.getSettings(airline);
  if (!settings?.encryptedUsername || !settings.encryptedPassword) throw new Error(`No credentials configured for ${airline}`);
  return { label: "admin", username: decryptSecret(settings.encryptedUsername), password: decryptSecret(settings.encryptedPassword) };
}

function getAirlinePool(airline: AirlineKey, handler: typeof bookEnuguAirOnHold, fareClassPreference: [string, string]): Promise<AirlineWorkerPool> {
  const logTag = `${airline.toLowerCase()}-pool`;
  let poolPromise = airlinePoolPromises.get(airline);
  if (!poolPromise) {
    poolPromise = (async () => {
      const listed = loadAccountsFromEnv(airline);
      const accounts = listed ?? [await officeLogin(airline)];
      console.log(`[${logTag}] initialized with ${accounts.length} account(s): ${accounts.map((a) => a.label).join(", ")}`);
      // Creates the Postgres claim row for each account if it doesn't
      // already exist — idempotent, and never touches an already-claimed
      // row (see AirlineWorkerSlotRepository.ensureSlots), so this is safe
      // to run on every process start, including mid-deploy overlap with
      // an old process that's still legitimately holding a claim.
      await AirlineWorkerSlotRepository.ensureSlots(airline, accounts.map((a) => a.label));
      return new AirlineWorkerPool(airline, accounts, async (job, account) =>
        executeBookingAutomation(
          job,
          handler,
          listed ? account : await officeLogin(airline).catch(() => account),
          fareClassPreference,
          // Every pool-managed booking gets a brand-new login — never a
          // cached/reused session — per explicit product direction after a
          // real "Invalid password" failure traced back to session reuse
          // across queued jobs on the same account.
          true
        )
      );
    })().catch((err) => {
      // A failed init must not wedge every future booking behind a
      // permanently-rejected promise — clear it so the next submission
      // retries from scratch (e.g. credentials get fixed in the meantime).
      airlinePoolPromises.delete(airline);
      throw err;
    });
    airlinePoolPromises.set(airline, poolPromise);
  }
  return poolPromise;
}

// Job-based Book-on-Hold. Unlike the old fire-and-forget version, the
// outcome (PNR, screenshot, or a categorized error) is now written back to
// the BookingJob row so any client — the chat today — can poll for it. The
// row is created by the caller (Next.js) with all request fields; we only
// receive its id, load it, run the multi-minute automation, and update it.
//
// Credentials are decrypted here, immediately before use, and never logged
// or included in a response — same rule CredentialService documents for
// SyncService. We still respond 202 immediately because the automation far
// outlasts any reasonable HTTP hold; progress lives in the row, not the
// connection.
app.post("/internal/travel-assistant/book-hold", async (req, res) => {
  const jobId = req.body?.jobId;
  if (!jobId || typeof jobId !== "string") {
    res.status(400).json({ error: "jobId is required" });
    return;
  }

  const job = await BookingJobRepository.findById(jobId);
  if (!job) {
    res.status(404).json({ error: `No booking job ${jobId}` });
    return;
  }
  if (job.status !== "PENDING") {
    // Already picked up (or terminal) — never run the same hold twice.
    res.status(409).json({ error: `Job ${jobId} is ${job.status}, not PENDING`, status: job.status });
    return;
  }

  const airline = job.airline;
  const handler = BOOK_ON_HOLD_HANDLERS[airline];
  if (!handler) {
    await BookingJobRepository.markFailed(jobId, "UNKNOWN", `"${airline}" has no book-on-hold automation implemented`, 0);
    res.status(404).json({ error: `"${airline}" has no book-on-hold automation implemented` });
    return;
  }

  const fareClassPreference = FARE_CLASS_PREFERENCE[airline];
  if (!fareClassPreference) {
    const message = `"${airline}" has no verified fare classband names configured — refusing to guess and risk selecting the wrong fare`;
    await BookingJobRepository.markFailed(jobId, "UNKNOWN", message, 0);
    res.status(422).json({ error: message });
    return;
  }

  // Prefer user's personal credentials if available, fall back to admin credentials
  let credentials: { username: string; password: string } | null = null;
  let credentialSource = "admin";

  if (job.userId) {
    try {
      const userCred = await UserCredentialRepository.findByUserAndAirline(job.userId, airline);
      if (userCred?.encryptedUsername && userCred.encryptedPassword) {
        credentials = {
          username: decryptSecret(userCred.encryptedUsername),
          password: decryptSecret(userCred.encryptedPassword),
        };
        credentialSource = "user";
      }
    } catch (err) {
      console.warn(`[book-hold] could not load user credentials for ${job.userId}/${airline}:`, err);
    }
  }

  // A personal (per-user) login is its own dedicated account — it never
  // contends with the shared admin pool, so it runs immediately, same as
  // before this feature (originally Enugu-only; now every bookable
  // airline). Only the admin-credential fallback case is a genuinely
  // SHARED resource that needs the worker pool/queue.
  if (credentialSource === "admin") {
    let pool: AirlineWorkerPool;
    try {
      pool = await getAirlinePool(airline, handler, fareClassPreference);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await BookingJobRepository.markFailed(jobId, "LOGIN_FAILED", message, 0);
      res.status(502).json({ error: message });
      return;
    }
    // The user's saved /settings choice for this airline, if any — absent
    // for a job with no sessionKey (e.g. triggered outside chat) or one
    // that never ran /settings, in which case the pool applies its own
    // default (any free account for ENUGU, the first configured account
    // for every other airline — see AirlineWorkerPool.submit).
    const preferredAccountLabel = job.sessionKey
      ? await UserAirlineAccountPreferenceRepository.get(job.sessionKey, airline)
      : null;
    const position = await pool.submit(job, preferredAccountLabel);
    console.log(
      `[book-hold] job=${jobId} ${airline} ${job.origin}->${job.destination} ${job.departureDate} — ${
        position === 0 ? "started immediately" : `queued at position ${position} (${pool.accountCount} account(s) configured)`
      }${preferredAccountLabel ? ` [preferred account: ${preferredAccountLabel}]` : ""}`
    );
    res.status(202).json({ accepted: true, jobId, airline, queuePosition: position });
    return;
  }

  // Fall back to admin/connector credentials if user credentials unavailable
  if (!credentials) {
    const settings = await AirlineWalletRepository.getSettings(airline);
    if (!settings?.encryptedUsername || !settings.encryptedPassword) {
      await BookingJobRepository.markFailed(jobId, "LOGIN_FAILED", `No credentials configured for ${airline}`, 0);
      res.status(502).json({ error: `No credentials configured for ${airline}` });
      return;
    }
    credentials = {
      username: decryptSecret(settings.encryptedUsername),
      password: decryptSecret(settings.encryptedPassword),
    };
  }

  console.log(
    `[book-hold] starting job=${jobId} ${airline} ${job.origin}->${job.destination} ${job.departureDate}${job.returnDate ? ` / return ${job.returnDate}` : ""} [using ${credentialSource} credentials]`
  );
  res.status(202).json({ accepted: true, jobId, airline });
  // One booking at a time per staff login: a second one picked for the same
  // login waits for the first (one portal session per account).
  const loginKey = `${job.userId ?? "admin"}:${airline}`;
  const before = personalLoginQueues.get(loginKey) ?? Promise.resolve();
  // Every booking logs in from scratch — never a saved session (TDIS team,
  // 2026-12-13: a stale session makes the booking fail).
  const run = before.then(() => executeBookingAutomation(job, handler, credentials!, fareClassPreference, true)).catch((err) => {
    console.error(`[book-hold] job=${jobId} failed outside the automation:`, err);
  });
  personalLoginQueues.set(loginKey, run);
  await run;
  if (personalLoginQueues.get(loginKey) === run) personalLoginQueues.delete(loginKey);
});

const personalLoginQueues = new Map<string, Promise<void>>();

// Open (un-use) an issued ValueJet ticket with the picked staff member's own
// ValueJet login — see ValueJetOpenTicket.ts. Called by the WhatsApp booking
// desk ("open tkt"). Waits for the result (about a minute); one job per
// login at a time, shared with that login's bookings.
// Reschedule a United / Enugu Air / XeJet / Rano ticket ("R ..." in a
// group) with the picked staff member's login — see VarsReschedule.ts.
// Returns { status: "quote", amount } with the payment page picture, or
// { status: "done" } when the change cost nothing and went through.
/** The new flight is full on USF ("sold out", no seats, no flight that day). */
const USF_SOLD_OUT = /sold out|seats? left|no flight on|no flight at|no fare/i;

/** A United USF login: this staff member's, else any saved one. Null when none is saved. */
async function unitedUsfLogin(userId: string): Promise<{ userId: string; credentials: { username: string; password: string } } | null> {
  try {
    const own = await UserCredentialRepository.findByUserAndAirline(userId, "UNITED_USF");
    const cred = own?.encryptedUsername && own.encryptedPassword
      ? own
      : (await UserCredentialRepository.listByAirline("UNITED_USF")).find((c) => c.encryptedUsername && c.encryptedPassword);
    if (!cred) return null;
    return { userId: cred.userId, credentials: { username: decryptSecret(cred.encryptedUsername), password: decryptSecret(cred.encryptedPassword) } };
  } catch (err) {
    console.warn(`[reschedule] no USF login: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

// POST { day?: "YYYY-MM-DD", airlines?: [...] } — the Daily Report for Air
// Peace, Aero, Ibom and Arik (TDIS, 2026-12-22): each portal's MCO file for
// the day (yesterday in Lagos by default), read by the same generator as a
// staff upload on the site; it saves on its own when everything reads
// cleanly, else it waits in the Daily Report tab for review.
// { day, reports: [{ airline, name, status, grandTotal, ticketCount, needsReview, unknownStaff, balance, duplicate } | { airline, name, error }] }
// Both WhatsApp numbers can ask at the same time: one run per day and set of
// airlines; a second ask while it runs (or up to 10 minutes after) gets the
// same answer with repeat: true, so only one posts it.
const dailyRuns = new Map<string, { at: number; done: boolean; run: Promise<{ day: string; reports: Record<string, unknown>[] }> }>();
const DAILY_REPEAT_MS = 10 * 60_000;

app.post("/internal/crane/daily-report", async (req, res) => {
  const body = (req.body ?? {}) as { day?: string; airlines?: string[] };
  const day = typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : yesterdayInLagos();
  const airlines = (Array.isArray(body.airlines) && body.airlines.length ? body.airlines : CRANE_AIRLINES).filter(isCraneAirline);
  const key = `${day}:${[...airlines].sort().join(",")}`;
  const earlier = dailyRuns.get(key);
  if (earlier && (!earlier.done || Date.now() - earlier.at < DAILY_REPEAT_MS)) {
    res.json({ ...(await earlier.run), repeat: true });
    return;
  }
  const entry = { at: Date.now(), done: false, run: dailyReport(day, airlines) };
  dailyRuns.set(key, entry);
  const out = await entry.run.finally(() => {
    entry.done = true;
    entry.at = Date.now();
  });
  res.json(out);
});

async function dailyReport(day: string, airlines: CraneAirline[]): Promise<{ day: string; reports: Record<string, unknown>[] }> {
  const reports: Record<string, unknown>[] = [];
  for (const airline of airlines) {
    const name = CRANE_PORTALS[airline].name;
    try {
      const login = await craneLogin(airline);
      if (!login) throw new Error(`No usable ${name} login is saved (Airline Connector)`);
      const file = await inTurn(() => whileBusy(airline, login.username, () => fetchCraneMcoFile(airline, login, day)), 3 * 60_000, airline);
      const hash = createHash("sha256").update(file.buffer).digest("hex");
      const same = await checkExactFileDuplicate(hash);
      if (same) {
        const text = await reportsDb.salesReport.findFirst({ where: { id: same.id }, select: { reportText: true } });
        reports.push({ airline, name, status: "SAVED", duplicate: true, balance: file.balance, reportText: text?.reportText });
        continue;
      }
      const r = await generateReport(airline as never, [{ name: file.name, buffer: file.buffer, mimeType: "application/vnd.ms-excel" }], { importedBy: "TDIS bot" });
      reports.push({
        airline,
        name,
        status: r.status,
        reportDate: r.reportDate,
        grandTotal: r.grandTotal,
        ticketCount: r.ticketCount,
        needsReview: r.needsReview,
        unknownStaff: r.unknownStaff,
        balance: file.balance,
        reportText: r.reportText,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.warn(`[daily-report] ${airline} ${day} failed: ${error}`);
      reports.push({ airline, name, error });
    }
  }
  return { day, reports };
}

// The deposit group, "TDIS Airline deposits and More": only the second
// number is in it. The bot's outbox sends these rows (as it sent the first
// ones by hand, 22 Dec 2026).
const DEPOSIT_GROUP = "120363199297503558@g.us";

/** Tonight's sales run, for the posts made from it. */
let nightlySales: { day: string; run: ReturnType<typeof dailyReport> } | null = null;

/** Every night at 00:10 Lagos (TDIS, 2026-12-23): yesterday's sales records for the four Crane airlines to the deposit group. */
async function postSalesReports(): Promise<void> {
  const day = yesterdayInLagos();
  try {
    const run = dailyReport(day, CRANE_AIRLINES.filter(isCraneAirline));
    nightlySales = { day, run };
    const { reports } = await run;
    for (const [i, r] of reports.entries()) {
      const text =
        typeof r.reportText === "string" && r.reportText.trim()
          ? r.reportText.trim()
          : `❌ *${r.name}* sales report for ${day} couldn't be made${r.error ? `: ${r.error}` : "."}`;
      await reportsDb.waOutbox.create({
        data: { channelId: "second", chatJid: DEPOSIT_GROUP, workflow: "REPORTS", payload: { kind: "text", text }, dedupeKey: `sales-${day}-${i}`, priority: 5 },
      });
    }
    console.log(`[daily-report] ${day}: ${reports.length} sales reports queued for the deposit group`);
  } catch (err) {
    console.error(`[daily-report] ${day} nightly run failed:`, err);
  }
}

// "Mr Shittu & TDIS": Damilola's part of the Aero sales record.
const SHITTU_GROUP = "120363416259910625@g.us";

/**
 * Every night at 00:16 Lagos (TDIS, 2026-12-23): Damilola's part of
 * yesterday's Aero sales record to Mr Shittu's group. Nothing recorded for
 * Damilola, or no Aero report: no message. Waits for the 00:10 run when it
 * is still going; after a restart it reads the saved report instead.
 */
async function postDamilolaAeroSales(): Promise<void> {
  const day = yesterdayInLagos();
  try {
    let reportText: unknown;
    if (nightlySales?.day === day) {
      const { reports } = await nightlySales.run;
      reportText = reports.find((r) => r.airline === "AERO")?.reportText;
    }
    if (typeof reportText !== "string" || !reportText.trim()) {
      const saved = await reportsDb.salesReport.findFirst({
        where: { airline: "AERO", reportDate: day.split("-").reverse().join("/"), supersededById: null },
        orderBy: { createdAt: "desc" },
        select: { reportText: true },
      });
      reportText = saved?.reportText;
    }
    if (typeof reportText !== "string" || !reportText.trim()) {
      console.warn(`[damilola-aero] ${day}: no Aero report to read, nothing posted`);
      return;
    }
    const text = staffSection(reportText, "DAMILOLA");
    if (!text) {
      console.log(`[damilola-aero] ${day}: nothing recorded for Damilola, nothing posted`);
      return;
    }
    await reportsDb.waOutbox.create({
      data: { channelId: "second", chatJid: SHITTU_GROUP, workflow: "REPORTS", payload: { kind: "text", text }, dedupeKey: `damilola-aero-${day}`, priority: 5 },
    });
    console.log(`[damilola-aero] ${day}: queued for Mr Shittu's group`);
  } catch (err) {
    console.error(`[damilola-aero] ${day} nightly run failed:`, err);
  }
}

// "Balance update" (TDIS, 2026-12-22): each Crane portal's TOTAL BALANCE on
// its Invoice List, in the deposit group's usual layout:
//   *BALANCE UPDATE*
//
//   Air Peace - 1,883,612
//   ...
//   Arik Air - 1,894,533.
let balanceRun: Promise<string> | null = null;
// USF: United's second login, read with the United reader.
const VARS_BALANCE_AIRLINES = [
  { login: "UNITED", reader: "UNITED", name: "United" },
  { login: "UNITED_USF", reader: "UNITED", name: "United (USF)" },
  { login: "RANO", reader: "RANO", name: "Rano Air" },
  { login: "ENUGU", reader: "ENUGU", name: "Enugu Air" },
  { login: "XEJET", reader: "XEJET", name: "XeJet" },
] as const;
// Overland Airways (TDIS, 2026-12-24): its own agent site in Edge; in the
// balance update only once someone has saved an Overland login.
const OVERLAND = "OVERLAND";
const hasBalanceReader = (airline: string) => isCraneAirline(airline) || airline === OVERLAND || VARS_BALANCE_AIRLINES.some((a) => a.login === airline);
/**
 * One airline's balance, read from its agent site and saved to the back
 * office Airlines tab (TDIS, 2026-12-23). United (USF) is read but not saved:
 * the tab has no tile for it.
 */
/** One airline's read may take at most this long, so a slow site can't hold up the others (TDIS, 2026-12-23). */
const BALANCE_READ_LIMIT_MS = 2 * 60_000;
function withinLimit<T>(work: Promise<T>, airline: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${airline}'s site took over 2 minutes`)), BALANCE_READ_LIMIT_MS).unref?.()),
  ]);
}

async function readAndSaveBalance(airline: string): Promise<number> {
  const started = Date.now();
  const runId = `balance-${started}`;
  let amount: number | null = null;
  let error: string | undefined;
  try {
    // Any free saved login (TDIS, 2026-12-23): every login shows the same
    // agency balance. A login busy with a booking, or holding the bot's
    // search session, goes last, so the read doesn't wait for it or throw
    // anyone off the portal; a login that fails is followed by the next.
    // Staff who signed out come first.
    const logins = await loginsInOrder(airline);
    if (!logins.length) throw new Error("no usable login saved");
    let lastErr: unknown;
    for (const { login, free, off } of logins) {
      try {
        if (isCraneAirline(airline)) {
          // A free login runs beside bookings; a busy one waits its turn.
          const lane = free ? `${airline}:balance:${login.username.toUpperCase()}` : airline;
          amount = await withinLimit(inTurn(() => whileBusy(airline, login.username, () => fetchCraneBalance(airline, login)), 2 * 60_000, lane), airline);
        } else if (airline === OVERLAND) {
          amount = await withinLimit(inTurn(() => fetchOverlandBalance(login), 2 * 60_000, `${OVERLAND}:balance`), airline);
        } else {
          const v = VARS_BALANCE_AIRLINES.find((a) => a.login === airline)!;
          const result = await withinLimit(inTurn(() => ConnectorRegistry.create(v.reader).runFullSync(login, runId), 3 * 60_000, `${v.reader}:balance`), airline);
          if (result.status !== "SUCCESS" || !result.balance) throw new Error(result.error ?? "no balance");
          amount = result.balance.totalBalance;
        }
        console.log(`[balance] ${airline} read with ${off ? "a signed-out person's" : free ? "a free" : "a busy"} login`);
        return amount;
      } catch (err) {
        lastErr = err;
        console.warn(`[balance] ${airline} with a ${free ? "free" : "busy"} login failed: ${err instanceof Error ? err.message : err}`);
      }
    }
    throw lastErr;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    if (airline !== "UNITED_USF") {
      await AirlineWalletRepository.recordSyncResult(
        { airline: airline as never, status: amount != null ? "SUCCESS" : "FAILED", ...(amount != null ? { balance: { totalBalance: amount, currency: "NGN" } } : {}), error, durationMs: Date.now() - started, runId, initiatedBy: "bot" },
        "BotBalanceRead",
        "SCHEDULED"
      ).catch((e) => console.warn(`[balance] couldn't save ${airline}'s balance: ${e}`));
    }
  }
}

/**
 * An airline's saved logins for a balance read or a signed-in quote: free ones first,
 * and of those the staff who signed out (TDIS, 2026-12-23), then newest first;
 * refused ones left out.
 */
interface OrderedLogin {
  userId: string;
  login: { username: string; password: string };
  free: boolean;
  off: boolean; // its owner signed out
}
async function loginsInOrder(airline: string): Promise<OrderedLogin[]> {
  if (!hasBalanceReader(airline)) throw new Error(`no balance reader for ${airline}`);
  const creds = (await UserCredentialRepository.listByAirline(airline as never))
    .filter((c) => c.encryptedUsername && c.encryptedPassword)
    .sort((a, b) => +b.updatedAt - +a.updatedAt);
  const sessionUser = isCraneAirline(airline) ? (await storedSignIn(airline).catch(() => null))?.username ?? null : null;
  const signedOut = await offShiftUsers();
  const out: OrderedLogin[] = [];
  for (const c of creds) {
    const login = { username: decryptSecret(c.encryptedUsername!), password: decryptSecret(c.encryptedPassword!) };
    if (isCraneAirline(airline) && (await refusedLogin(airline, login.username).catch(() => null))) continue;
    const free = !isCraneAirline(airline) || (!isLoginBusy(airline, login.username) && login.username.trim().toUpperCase() !== sessionUser);
    out.push({ userId: c.userId, login, free, off: signedOut.has(c.userId) });
  }
  const rank = (l: OrderedLogin) => (l.free ? 0 : 2) + (l.off ? 0 : 1);
  out.sort((a, b) => rank(a) - rank(b)); // the sort keeps newest first within each
  return isCraneAirline(airline) ? defaultFirst(out, await defaultLoginUser(airline)) : out;
}

function balanceUpdateText(): Promise<string> {
  // Asked twice while it runs: one run, the same answer.
  balanceRun ??= (async () => {
    const lines: string[] = [];
    // Air Peace, Aero, Ibom, Arik; then United, United (USF), Rano, Enugu Air
    // and XeJet ("Agent Credit Limit", closed with Cancel). Each is saved to
    // the Airlines tab as it's read.
    const all = [
      ...CRANE_AIRLINES.filter(isCraneAirline).map((a) => ({ airline: a as string, name: CRANE_PORTALS[a].name })),
      ...VARS_BALANCE_AIRLINES.map((v) => ({ airline: v.login as string, name: v.name })),
      ...((await UserCredentialRepository.listByAirline(OVERLAND as never).catch(() => [])).length ? [{ airline: OVERLAND, name: "Overland" }] : []),
    ];
    for (const { airline, name } of all) {
      try {
        const balance = await readAndSaveBalance(airline);
        lines.push(`${name} - ${Math.round(balance).toLocaleString("en-US")}`);
      } catch (err) {
        console.warn(`[balance-update] ${airline} failed: ${err instanceof Error ? err.message : String(err)}`);
        lines.push(`${name} - couldn't read`);
      }
    }
    if (lines.length) lines[lines.length - 1] += ".";
    // No date or time (TDIS, 2026-12-22): the heading bold in capitals, then a blank line.
    return ["*BALANCE UPDATE*", "", ...lines].join("\n");
  })().finally(() => {
    balanceRun = null;
  });
  return balanceRun;
}

// POST { airline } — a ticket was issued on this airline (TDIS, 2026-12-23):
// its balance is read again and saved to the Airlines tab, nothing posted to
// any group. Answers at once; several issuances close together share one read.
const balanceRefresh = new Map<string, { running: boolean; again: boolean }>();
app.post("/internal/balance/refresh", (req, res) => {
  const airline = String((req.body ?? {}).airline ?? "").toUpperCase();
  if (!hasBalanceReader(airline)) {
    res.status(400).json({ error: `no balance reader for "${airline}"` });
    return;
  }
  const state = balanceRefresh.get(airline) ?? { running: false, again: false };
  balanceRefresh.set(airline, state);
  res.status(202).json({ ok: true });
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  void (async () => {
    do {
      state.again = false;
      try {
        const amount = await readAndSaveBalance(airline);
        console.log(`[balance] ${airline} after issuance: ${Math.round(amount).toLocaleString("en-US")}`);
      } catch (err) {
        console.warn(`[balance] ${airline} after issuance failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } while (state.again);
    state.running = false;
  })();
});

// POST — "bal update" in the deposit group.
// { chatJid, channelId } (TDIS, 2026-12-23): answered at once with
// { queued: true }; the message is sent to that chat through the outbox when
// every airline has been read. Reading takes several minutes, and a request
// held that long was cut off (HTTP 502) and staff got "Balance update failed".
// Without chatJid (older bots): { text } when done, as before.
app.post("/internal/crane/balance-update", async (req, res) => {
  const { chatJid, channelId } = (req.body ?? {}) as { chatJid?: string; channelId?: string };
  if (!chatJid) {
    res.json({ text: await balanceUpdateText() });
    return;
  }
  res.status(202).json({ queued: true });
  const send = (text: string, kind: string) =>
    reportsDb.waOutbox.create({
      data: { channelId: channelId || "second", chatJid, workflow: "BALANCE", payload: { kind: "text", text }, dedupeKey: `balance-${kind}-${Date.now()}`, priority: 5 },
    });
  try {
    await send(await balanceUpdateText(), "req");
    console.log("[balance-update] requested balance update queued");
  } catch (err) {
    console.error("[balance-update] requested run failed:", err);
    await send("Balance update failed, please try again in a few minutes.", "failed").catch(() => {});
  }
});

/**
 * Every night (TDIS, 2026-12-23): the balances are read from 23:57 Lagos and
 * the update goes to the deposit group at 00:00, or as soon after as the
 * reading finishes, never before midnight.
 */
async function postBalanceUpdate(): Promise<void> {
  try {
    // The coming midnight in Lagos (UTC+1, no summer time).
    const lagosNow = new Date(Date.now() + 60 * 60_000);
    const midnight = Date.UTC(lagosNow.getUTCFullYear(), lagosNow.getUTCMonth(), lagosNow.getUTCDate() + 1) - 60 * 60_000;
    const text = await balanceUpdateText();
    const wait = midnight - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const day = new Date(midnight + 60 * 60_000).toISOString().slice(0, 10);
    await reportsDb.waOutbox.create({
      data: { channelId: "second", chatJid: DEPOSIT_GROUP, workflow: "BALANCE", payload: { kind: "text", text }, dedupeKey: `balance-${day}`, priority: 5 },
    });
    console.log("[balance-update] nightly balance update queued for the deposit group");
  } catch (err) {
    console.error("[balance-update] nightly run failed:", err);
  }
}

/** Yesterday's date in Lagos (UTC+1, no summer time). */
function yesterdayInLagos(): string {
  const lagos = new Date(Date.now() + 60 * 60_000);
  lagos.setUTCDate(lagos.getUTCDate() - 1);
  return lagos.toISOString().slice(0, 10);
}

/** The staff member whose saved login this is ("Muhammed"), or null. */
async function staffForLogin(airline: CraneAirline, username: string): Promise<string | null> {
  for (const c of await UserCredentialRepository.listByAirline(airline as never)) {
    if (!c.encryptedUsername) continue;
    let name: string;
    try {
      name = decryptSecret(c.encryptedUsername);
    } catch {
      continue;
    }
    if (name.trim().toUpperCase() !== username) continue;
    const staff = await reportsDb.staffAccount.findUnique({ where: { id: c.userId }, select: { firstName: true, lastName: true } }).catch(() => null);
    return staff ? `${staff.firstName} ${staff.lastName}`.trim() : null;
  }
  return null;
}

export function refusedLoginMessage(airline: string, staff: string | null, said: string): string {
  const whose = staff ? `${staff}'s` : "A saved";
  return [
    `🔐 *${airline}: ${whose} password was refused*`,
    `${airline} said: "${said}"`,
    "",
    `I've stopped using ${staff ? `${staff}'s` : "this"} ${airline} login and won't try it again.`,
    `${staff ? `${staff}, please` : "Please"} reset your ${airline} password and save the new one on the Airline Connector page.`,
  ].join("\n");
}

// POST — the booking desk, every few minutes: "<airline> needs a sign-in",
// once each, for the control room. { alerts: [{ airline, name, since, reason }] }.
app.post("/internal/crane/signin-alerts", async (_req, res) => {
  try {
    const alerts = [];
    for (const airline of CRANE_AIRLINES) {
      const alert = await takeSignInAlert(airline);
      if (alert) alerts.push({ airline, name: CRANE_PORTALS[airline].name, since: alert.since, reason: alert.reason });
      // A refused password (TDIS, 2026-12-22): whose login, and what to do.
      for (const refused of await takeRefusedLogins(airline)) {
        const staff = await staffForLogin(airline, refused.username);
        alerts.push({ airline, name: CRANE_PORTALS[airline].name, since: refused.since, reason: refused.reason, staff, message: refusedLoginMessage(CRANE_PORTALS[airline].name, staff, refused.reason) });
      }
    }
    res.json({ alerts });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST { userId, until } — this staff member signed out (until: when the shift
// ends, epoch ms), or in again (until: null). See offShift.ts.
app.post("/internal/logins/off-shift", async (req, res) => {
  const { userId, until } = (req.body ?? {}) as { userId?: string; until?: number | null };
  if (!userId || !(until === null || Number.isFinite(until))) {
    res.status(400).json({ error: "userId and until (epoch ms, or null) are required" });
    return;
  }
  try {
    await setOffShift(userId, until as number | null);
    console.log(`[off-shift] a staff member signed ${until === null ? "in" : `out, until ${new Date(until as number).toISOString()}`}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST { userId, airline } — this login was just saved on the Airline Connector
// page (TDIS, 2026-12-28): tried once with the airline, see checkSavedLogin.ts.
// Answers at once; the page reads the result from the saved login.
app.post("/internal/logins/check", (req, res) => {
  const { userId, airline: raw } = (req.body ?? {}) as { userId?: string; airline?: string };
  const airline = toStaffLoginAirline(raw);
  if (!userId || !airline || !canCheckLogin(airline)) {
    res.status(400).json({ error: "userId and an airline whose login can be checked are required" });
    return;
  }
  res.status(202).json({ checking: true });
  void checkSavedLogin(userId, airline, personalLoginQueues);
});

// POST { userId, airline } — "reset" in the control room: this staff
// member's saved airline sessions are dropped, so the next try logs in afresh.
app.post("/internal/sessions/forget", async (req, res) => {
  const { userId, airline } = (req.body ?? {}) as { userId?: string; airline?: string };
  if (!userId || !airline) {
    res.status(400).json({ error: "userId and airline are required" });
    return;
  }
  try {
    const cred = await UserCredentialRepository.findByUserAndAirline(userId, airline as never);
    const forgotten = cred?.encryptedUsername ? forgetSessionsOf(decryptSecret(cred.encryptedUsername)) : 0;
    res.json({ forgotten });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST { text } — "Q USF ABV-LOS 20 Dec": fares on the United USF login, for
// the control room (TDIS, 2026-12-17). { route, date, lines } or 422.
app.post("/internal/vars/usf-quote", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  const quoted = typeof req.body?.quoted === "string" ? req.body.quoted : "";
  let ask: ReturnType<typeof parseRescheduleText>;
  try {
    let earlier: ReturnType<typeof parseRescheduleText> | null = null;
    try {
      earlier = quoted.trim() ? parseRescheduleText(quoted) : null;
    } catch {
      earlier = null;
    }
    ask = parseRescheduleText(text, earlier);
  } catch (err) {
    res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (!ask.origin || !ask.destination) {
    res.status(422).json({ error: "No route (e.g. Q USF ABV-LOS 20 Dec)" });
    return;
  }
  // A return date (TDIS, 2026-12-17): the way back is quoted too. From the
  // message itself when it names the route, else from the message replied to.
  const ownRoute = parseFlightQuery(text);
  const returnDate = (ownRoute.origin && ownRoute.destination ? ownRoute.returnDate : quoted.trim() ? parseFlightQuery(quoted).returnDate : null) ?? null;
  const legs = [{ origin: ask.origin, destination: ask.destination, date: ask.date }];
  if (returnDate && returnDate !== ask.date) legs.push({ origin: ask.destination, destination: ask.origin, date: returnDate });
  const usf = await unitedUsfLogin("");
  if (!usf) {
    res.status(422).json({ error: "No United USF login is saved yet (Airline Connector)" });
    return;
  }
  type Leg = { route: string; date: string; lines: string[]; noPromo: boolean };
  const key = `${usf.userId}:UNITED_USF`;
  const before = personalLoginQueues.get(key) ?? Promise.resolve();
  let outcome: { ok: true; legs: Leg[] } | { ok: false; error: string } = { ok: false, error: "not run" };
  const run = before.then(async () => {
    try {
      const out: Leg[] = [];
      for (const leg of legs) {
        // The normal portal's fares alongside, so staff needn't check it (TDIS, 2026-12-17).
        const normalSearch = searchUnitedNigeriaFlights(leg)
          .then((r) => r.options)
          .catch((err) => {
            console.warn(`[usf-quote] normal United search failed: ${err instanceof Error ? err.message : String(err)}`);
            return null;
          });
        const quote = await quoteVarsWithLogin(VARS_PORTALS.UNITED, usf.credentials, leg);
        out.push({ route: `${leg.origin}-${leg.destination}`, date: leg.date, lines: quoteLines(quote, await normalSearch), noPromo: noPromo(quote) });
      }
      outcome = { ok: true, legs: out };
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  personalLoginQueues.set(key, run);
  await run;
  if (personalLoginQueues.get(key) === run) personalLoginQueues.delete(key);
  const done = outcome as { ok: true; legs: Leg[] } | { ok: false; error: string };
  if (!done.ok) {
    console.warn(`[usf-quote] ${ask.origin}-${ask.destination} ${ask.date} failed: ${done.error}`);
    res.status(422).json({ error: done.error });
    return;
  }
  res.json({ legs: done.legs });
});

app.post("/internal/vars/reschedule", async (req, res) => {
  const { userId, airline, pnr, text, confirmFree } = (req.body ?? {}) as {
    userId?: string;
    airline?: string;
    pnr?: string;
    text?: string;
    confirmFree?: boolean; // the control room said Y to a free change
    time?: string; // the flight time the group picked
  };
  const crane = isCraneAirline(airline) ? airline : null;
  const portal = crane
    ? { label: CRANE_PORTALS[crane].name }
    : airline
      ? VARS_PORTALS[airline as keyof typeof VARS_PORTALS]
      : undefined;
  if (!userId || !pnr || !text || !portal) {
    res.status(400).json({ error: "userId, airline (UNITED/ENUGU/XEJET/RANO/AIRPEACE/AERO/IBOM/ARIK), pnr and text are required" });
    return;
  }
  let change: ReturnType<typeof parseRescheduleText>;
  try {
    change = parseRescheduleText(text);
    if (typeof req.body?.time === "string" && /^\d{2}:\d{2}$/.test(req.body.time)) change = { ...change, time: req.body.time, sameTime: false };
  } catch (err) {
    res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  let credentials: { username: string; password: string };
  try {
    const cred = await UserCredentialRepository.findByUserAndAirline(userId, airline as never);
    if (!cred?.encryptedUsername || !cred.encryptedPassword) {
      res.status(400).json({ error: `That staff member has no ${portal.label} login saved` });
      return;
    }
    credentials = { username: decryptSecret(cred.encryptedUsername), password: decryptSecret(cred.encryptedPassword) };
  } catch (err) {
    res.status(500).json({ error: `Couldn't load the ${portal.label} login: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const loginKey = `${userId}:${airline}`;
  const before = personalLoginQueues.get(loginKey) ?? Promise.resolve();
  type Outcome = { ok: true; result: Awaited<ReturnType<typeof rescheduleVarsTicket>> } | { ok: false; error: string };
  let outcome = { ok: false, error: "not run" } as Outcome;
  // The Y to a free change: finished on the page left open for it, without
  // queueing behind other logins' jobs (heldChange.ts). Else the whole change.
  let mayBeDone = false;
  let finished = false;
  if (confirmFree === true) {
    const started = Date.now();
    try {
      const last = crane
        ? await finishCraneChange(crane, pnr, change)
        : await finishVarsChange(portal as (typeof VARS_PORTALS)[keyof typeof VARS_PORTALS], pnr, change);
      if (last?.kind === "done") {
        outcome = { ok: true, result: last.result };
        finished = true;
        console.log(`[reschedule] ${airline} ${pnr}: finished on the waiting page in ${Date.now() - started} ms`);
      } else {
        mayBeDone = last?.pressed ?? false;
        console.log(`[reschedule] ${airline} ${pnr}: ${last ? last.why : "no page waiting"}, running the whole change`);
      }
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
      finished = true;
    }
  }
  const run = finished ? Promise.resolve() : before.then(async () => {
    try {
      // Crane (Air Peace, Aero, Ibom, Arik): one search per portal session, so in turn with the bookings and quotes.
      outcome = {
        ok: true,
        result: crane
          ? await inTurn(() => whileBusy(crane, credentials?.username, () => rescheduleCraneTicket(crane, credentials, pnr, change, confirmFree === true, mayBeDone)), 3 * 60_000, crane)
          : await rescheduleVarsTicket(portal as (typeof VARS_PORTALS)[keyof typeof VARS_PORTALS], credentials, pnr, change, confirmFree === true),
      };
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  if (!finished) personalLoginQueues.set(loginKey, run);
  await run;
  if (personalLoginQueues.get(loginKey) === run) personalLoginQueues.delete(loginKey);
  let done = outcome as Outcome;
  // United tickets booked on the USF login aren't found with the normal one:
  // try USF, and when USF has no seat on the new flight, staff mail United
  // (TDIS, 2026-12-17).
  if (!done.ok && airline === "UNITED" && /couldn't open booking/i.test(done.error)) {
    const usf = await unitedUsfLogin(userId);
    if (usf) {
      console.log(`[reschedule] UNITED ${pnr} not found on the United login, trying USF`);
      const usfKey = `${usf.userId}:UNITED_USF`;
      const prior = personalLoginQueues.get(usfKey) ?? Promise.resolve();
      let usfOutcome = { ok: false, error: "not run" } as Outcome;
      const usfRun = prior.then(async () => {
        try {
          usfOutcome = { ok: true, result: await rescheduleVarsTicket(VARS_PORTALS.UNITED, usf.credentials, pnr, change, confirmFree === true) };
        } catch (err) {
          usfOutcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      });
      personalLoginQueues.set(usfKey, usfRun);
      await usfRun;
      if (personalLoginQueues.get(usfKey) === usfRun) personalLoginQueues.delete(usfKey);
      done = usfOutcome as Outcome;
      if (!done.ok && USF_SOLD_OUT.test(done.error)) {
        console.log(`[reschedule] UNITED ${pnr} sold out on USF (${done.error}): mail United`);
        const route = change.origin && change.destination ? `${change.origin}-${change.destination}` : null;
        res.json({ status: "mail", lastName: null, lastNames: [], flights: [], route, time: change.time, label: "United Nigeria (USF)" });
        return;
      }
    }
  }
  if (!done.ok) {
    console.warn(`[reschedule] ${airline} ${pnr} failed: ${done.error}`);
    res.status(422).json({ error: done.error });
    return;
  }
  const r = done.result;
  if (r.status === "choose") {
    res.json({ status: "choose", times: r.times, date: r.date, route: r.route });
    return;
  }
  if (r.status === "noseat") {
    res.json({ status: "noseat", cabin: r.cabin, flight: r.flight, seats: r.seats });
    return;
  }
  if (r.status === "free") {
    res.json({ status: "free", oldFlight: r.oldFlight, newFlight: r.newFlight });
    return;
  }
  if (r.status === "mail") {
    res.json({ status: "mail", lastName: r.lastName, lastNames: r.lastNames, flights: r.flights, route: r.route, time: r.time, label: portal.label });
    return;
  }
  res.json({ status: r.status, amount: r.status === "quote" ? r.amount : 0, flight: r.flight, screenshot: r.screenshot.toString("base64") });
});

// POST { userId, airline, pnr } — "rebook" on a ticket staff booked by hand
// (TDIS, 2026-12-26): who is on the PNR, their contacts and its flights, with
// the picked staff member's login. Reads only.
app.post("/internal/rebook/read-pnr", requireInternalApiKey, async (req, res) => {
  const { userId, airline, pnr } = (req.body ?? {}) as { userId?: string; airline?: string; pnr?: string };
  const crane = isCraneAirline(airline) ? airline : null;
  const portal = !crane && airline ? VARS_PORTALS[airline as keyof typeof VARS_PORTALS] : undefined;
  if (!userId || !pnr || !/^[A-Za-z0-9]{5,8}$/.test(pnr) || (!crane && !portal)) {
    res.status(400).json({ error: "userId, airline and pnr are required" });
    return;
  }
  const loginKey = `${userId}:${airline}`;
  const before = personalLoginQueues.get(loginKey) ?? Promise.resolve();
  const read = before.then(async () => {
    const cred = await UserCredentialRepository.findByUserAndAirline(userId, airline as never);
    if (!cred?.encryptedUsername || !cred.encryptedPassword) throw new Error("That staff member has no login saved for this airline");
    const credentials = { username: decryptSecret(cred.encryptedUsername), password: decryptSecret(cred.encryptedPassword) };
    // Crane keeps one search per portal session: in turn with the bookings and quotes.
    return crane
      ? await inTurn(() => whileBusy(crane, credentials.username, () => readCranePnr(crane, credentials, pnr)), 3 * 60_000, crane)
      : await readVarsPnr(portal!, credentials, pnr);
  });
  const settled = read.then(() => undefined, () => undefined);
  personalLoginQueues.set(loginKey, settled);
  try {
    res.json(await read);
  } catch (err) {
    const error = err instanceof Error ? err.message.split("\n")[0] : String(err);
    console.warn(`[read-pnr] ${airline} ${pnr} failed: ${error}`);
    res.status(422).json({ error });
  } finally {
    if (personalLoginQueues.get(loginKey) === settled) personalLoginQueues.delete(loginKey);
  }
});

app.post("/internal/valuejet/open-ticket", async (req, res) => {
  const { userId, pnr } = (req.body ?? {}) as { userId?: string; pnr?: string };
  if (!userId || !pnr) {
    res.status(400).json({ error: "userId and pnr are required" });
    return;
  }
  let credentials: { username: string; password: string };
  try {
    const cred = await UserCredentialRepository.findByUserAndAirline(userId, "VALUEJET");
    if (!cred?.encryptedUsername || !cred.encryptedPassword) {
      res.status(400).json({ error: "That staff member has no ValueJet login saved" });
      return;
    }
    credentials = { username: decryptSecret(cred.encryptedUsername), password: decryptSecret(cred.encryptedPassword) };
  } catch (err) {
    res.status(500).json({ error: `Couldn't load the ValueJet login: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const loginKey = `${userId}:VALUEJET`;
  const before = personalLoginQueues.get(loginKey) ?? Promise.resolve();
  type Outcome = { ok: true; result: Awaited<ReturnType<typeof openValueJetTicket>> } | { ok: false; error: string };
  let outcome = { ok: false, error: "not run" } as Outcome;
  const run = before.then(async () => {
    try {
      outcome = { ok: true, result: await openValueJetTicket(credentials, pnr) };
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  personalLoginQueues.set(loginKey, run);
  await run;
  if (personalLoginQueues.get(loginKey) === run) personalLoginQueues.delete(loginKey);
  const done = outcome as Outcome;
  if (!done.ok) {
    console.warn(`[open-ticket] ${pnr} failed: ${done.error}`);
    res.status(422).json({ error: done.error });
    return;
  }
  res.json({
    pnr: done.result.pnr,
    tickets: done.result.tickets,
    flightsCancelled: done.result.flightsCancelled,
    screenshot: done.result.screenshot ? done.result.screenshot.toString("base64") : null,
  });
});

const PORT = Number(process.env.PORT) || 4100;
// SEARCH_ONLY=true runs just the public flight search (no airline logins):
// the balance-sync scheduler never starts, so no DATABASE_URL or airline
// credentials are needed. Sync/book-hold endpoints still exist but will
// fail without them.
const SEARCH_ONLY = process.env.SEARCH_ONLY === "true";
// The nightly posts to the deposit group. Production runs with
// SEARCH_ONLY=true (no balance-sync scheduler) but has the database and the
// airline logins, so there they run anyway; a local SEARCH_ONLY copy never posts.
const NIGHTLY_POSTS = !SEARCH_ONLY || process.env.RAILWAY_ENVIRONMENT_NAME === "production";

app.listen(PORT, () => {
  console.log(`[connector-service] listening on :${PORT}${SEARCH_ONLY ? " (SEARCH_ONLY — scheduler disabled)" : ""}`);
  // Both browsers open now, one after the other, so the first quote after a
  // restart doesn't wait for them (it once took 46s; TDIS, 2026-12-24).
  if (process.env.RAILWAY_ENVIRONMENT) {
    const t0 = Date.now();
    void warmVarsBrowser()
      .then(warmCraneBrowser)
      .then(() => console.log(`[connector-service] browsers ready in ${Date.now() - t0}ms`))
      .catch((err) => console.warn(`[connector-service] browsers not opened early: ${err instanceof Error ? err.message : err}`));
  }
  if (!SEARCH_ONLY) startScheduler();
  if (NIGHTLY_POSTS) {
    startAuctionAlerts();
    cron.schedule("57 23 * * *", () => void postBalanceUpdate(), { timezone: "Africa/Lagos" });
    cron.schedule("10 0 * * *", () => void postSalesReports(), { timezone: "Africa/Lagos" });
    cron.schedule("16 0 * * *", () => void postDamilolaAeroSales(), { timezone: "Africa/Lagos" });
    // The AI's use yesterday, to the control room (TDIS, 2026-12-30).
    cron.schedule("5 8 * * *", () => void postDailyUsage().then((sent) => console.log(`[ai-usage] morning summary ${sent ? "queued" : "not needed"}`), (err) => console.error("[ai-usage] morning summary failed:", err)), { timezone: "Africa/Lagos" });
    console.log("[nightly-posts] on: balance update read 23:57, sent 00:00, sales reports 00:10, Damilola's Aero sales 00:16 (Lagos)");
  }
});
