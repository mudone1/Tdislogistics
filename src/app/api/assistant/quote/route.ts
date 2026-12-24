import { guarded } from "@/modules/staff/apiGuard";
import { NextResponse } from "next/server";
import { parseFlightQuery } from "@/modules/travel-assistant/parser/parseFlightQuery";
import { handleAssistantMessage, handleReturnLeg, type ReturnLegFollowUp } from "@/modules/travel-assistant/ai/ConversationOrchestrator";
import { formatLeg, formatRouteHeader } from "@/modules/travel-assistant/formatting/formatFlightResults";
import type { FlightSearchResult } from "@/modules/travel-assistant/core/types";
import { replyText } from "@/modules/whatsapp-ops/templates/server";

// Was 60. Raised so the WhatsApp quote can wait for Air Peace / Ibom / Arik /
// Aero fares (FlyBro, up to ~110s on a cold route) instead of sending links.
// 120 was already running on this project (sales-reports routes).
export const maxDuration = 180;

const BASE_URL = process.env.CONNECTOR_SERVICE_URL;
const API_KEY = process.env.CONNECTOR_SERVICE_API_KEY;


interface PendingRoundTrip {
  origin: string;
  destination: string;
  date: string;
}

// WhatsApp search-only bot: airline searches must finish by this long after
// the request arrived, leaving room to save and send the reply inside the
// 180s limit above. Slow airlines get their own longer waits within it.
// 85s (TDIS, 2026-12-15: quotes in about a minute and a half, every airline
// searched); was 170s.
// 140s since 2026-12-23: an airline FlyBro has no price for is read on its own
// site, signed in, instead of being sent as a link (quoteSearch signIn). A
// quote FlyBro answers takes no longer than before.
const SEARCH_ONLY_DEADLINE_MS = 140_000;

async function handlePOST(req: Request) {
  const receivedAt = Date.now();
  const body = (await req.json().catch(() => ({}))) as {
    message?: string;
    pending?: PendingRoundTrip;
    sessionKey?: string;
    displayName?: string | null;
    isAuthenticated?: boolean;
    searchOnly?: boolean;
    splitRoundTrip?: boolean;
    returnLeg?: ReturnLegFollowUp;
  };

  // Second half of a split round trip (see OrchestratorInput.splitRoundTrip):
  // the return leg only, with its own 60s and its own error reply.
  if (body.returnLeg && body.sessionKey) {
    const leg = body.returnLeg;
    const valid =
      /^[A-Z]{3}$/.test(leg.origin ?? "") && /^[A-Z]{3}$/.test(leg.destination ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(leg.date ?? "") && typeof leg.message === "string";
    if (!valid) return NextResponse.json({ error: "invalid returnLeg" }, { status: 400 });
    const legError = await replyText("search.return_leg_failed", { origin: leg.origin, destination: leg.destination, date: leg.date });
    try {
      const result = await handleReturnLeg(
        {
          sessionKey: body.sessionKey,
          displayName: body.displayName ?? null,
          isAuthenticated: body.isAuthenticated ?? false,
          searchOnly: body.searchOnly === true,
          deadlineAt: body.searchOnly === true ? receivedAt + SEARCH_ONLY_DEADLINE_MS : undefined,
        },
        { ...leg, timeOfDay: leg.timeOfDay ?? null, airline: leg.airline ?? null }
      );
      if (body.searchOnly === true && result.reply.includes("Please tell Muhammed")) {
        console.warn("[assistant] return-leg error reply replaced:", result.reply);
        return NextResponse.json({ ...result, reply: legError });
      }
      if (body.searchOnly === true) {
        return NextResponse.json({ ...result, reply: result.reply.replace(/\n?Ref: TDIS-\d{8}-\d{3}[ \t]*/gi, "").trim() });
      }
      return NextResponse.json(result);
    } catch (err) {
      console.error("[assistant] return leg failed:", err);
      return NextResponse.json({ reply: legError });
    }
  }

  const message = body.message;
  if (!message || !message.trim()) {
    return NextResponse.json({ reply: 'Send me a route and a date, e.g. "Enugu ABV-LOS today".' });
  }

  // LLM-backed conversational path — used whenever MUSE_API_KEY or
  // GROQ_API_KEY is configured (museClient.ts tries Muse first, falls back
  // to Groq — see that file's trial-period-fallback comment) and the
  // caller identifies its session. Falls through to the original
  // deterministic parser below otherwise, so nothing breaks for callers
  // that predate this or when neither key is set. CHANGED (2026-08-16):
  // Muse (Meta's Model API) is now the primary provider, with Groq kept as
  // an automatic fallback until Muse is confirmed reliable in production
  // — so this gate only needs at least one of the two configured, not
  // specifically Muse.
  if ((process.env.MISTRAL_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY) && body.sessionKey) {
    try {
      const result = await handleAssistantMessage({
        sessionKey: body.sessionKey,
        displayName: body.displayName ?? null,
        isAuthenticated: body.isAuthenticated ?? false,
        message,
        searchOnly: body.searchOnly === true,
        splitRoundTrip: body.splitRoundTrip === true,
        deadlineAt: body.searchOnly === true ? receivedAt + SEARCH_ONLY_DEADLINE_MS : undefined,
      });
      // Search-only bot: staff-facing error details ("Please tell Muhammed
      // the reason...") are replaced with one plain message. The real reason
      // stays in the Vercel logs.
      if (body.searchOnly === true && result.reply.includes("Please tell Muhammed")) {
        console.warn("[assistant] search-only error reply replaced:", result.reply);
        return NextResponse.json({ ...result, reply: await replyText("search.unreachable") });
      }
      // Search-only bot: quotes end without the "Ref: TDIS-..." line.
      if (body.searchOnly === true) {
        return NextResponse.json({ ...result, reply: result.reply.replace(/\n?Ref: TDIS-\d{8}-\d{3}[ \t]*/gi, "").trim() });
      }
      return NextResponse.json(result);
    } catch (err) {
      // CORRECTED (2026-08-11, live): silently falling through to the
      // legacy parser below on ANY exception here has now caused two
      // separate production incidents — that parser has zero concept of
      // booking (it can only ever run a plain search), so a genuine
      // mid-request failure (this session's earlier OpenAI-credit
      // exhaustion; a real bug/DB error live-confirmed on this run) turned
      // a booking request into a plain single-airline search with no
      // warning at all — a user asking to book got a fare quote instead,
      // silently. Surface the real failure instead, same "never silently
      // substitute wrong behavior for a real error" policy already applied
      // everywhere else in this codebase. The fallback below still exists
      // for its original purpose — MUSE_API_KEY not configured, or no
      // sessionKey — genuine config gaps, not mid-request exceptions.
      console.error("[assistant] orchestrator failed:", err);
      if (body.searchOnly === true) return NextResponse.json({ reply: await replyText("search.unreachable") });
      const reason = err instanceof Error ? err.message : String(err);
      return NextResponse.json({
        reply: `I couldn't process that just now — mind trying again in a moment? Please tell Muhammed the reason for the error, and he'll fix it: "${reason}"`,
      });
    }
  }

  if (body.pending) {
    const dateOnly = parseFlightQuery(message).date;
    if (!dateOnly) {
      return NextResponse.json({
        reply: "I still couldn't find a date in that. What date would you like to return?",
        pending: body.pending,
      });
    }
    return runRoundTrip(body.pending.origin, body.pending.destination, body.pending.date, dateOnly);
  }

  const parsed = parseFlightQuery(message);

  if (!parsed.origin || !parsed.destination) {
    return NextResponse.json({
      reply:
        'I couldn\'t figure out the route from that. Try something like "ABV-LOS today" or "from Lagos to Enugu tomorrow".',
      parsed,
    });
  }

  const date = parsed.date ?? new Date().toISOString().slice(0, 10);

  if (parsed.isRoundTrip && parsed.needsReturnDate) {
    return NextResponse.json({
      reply: await replyText("search.ask_return_date", { destination: parsed.destination, date }),
      pending: { origin: parsed.origin, destination: parsed.destination, date } as PendingRoundTrip,
      parsed,
    });
  }

  if (parsed.isRoundTrip && parsed.returnDate) {
    return runRoundTrip(parsed.origin, parsed.destination, date, parsed.returnDate);
  }

  return runOneWay(parsed.origin, parsed.destination, date);
}

async function runOneWay(origin: string, destination: string, date: string) {
  const check = await ensureConfigured();
  if (check) return check;

  try {
    const data = await callSearch(origin, destination, date);
    if (data.error) return NextResponse.json({ reply: await replyText("search.failed", { reason: data.error }) });
    return NextResponse.json({ reply: `${formatRouteHeader(origin, destination, date)}\n${formatLeg(data)}`, result: data });
  } catch (err) {
    return NextResponse.json({ reply: await replyText("search.failed", { reason: err instanceof Error ? err.message : String(err) }) });
  }
}

async function runRoundTrip(origin: string, destination: string, outboundDate: string, returnDate: string) {
  const check = await ensureConfigured();
  if (check) return check;

  try {
    // Sequential, not Promise.all — running two full Chromium instances at
    // once appears to exceed Railway's available memory, causing one to
    // get killed mid-search ("Target page, context or browser has been
    // closed"). Slower, but reliable.
    const outbound = await callSearch(origin, destination, outboundDate);
    const back = await callSearch(destination, origin, returnDate);

    if (outbound.error || back.error) {
      return NextResponse.json({ reply: await replyText("search.failed", { reason: outbound.error || back.error }) });
    }

    const reply =
      `Outbound \u2014 ${formatRouteHeader(origin, destination, outboundDate)}\n${formatLeg(outbound)}\n\n` +
      `Return \u2014 ${formatRouteHeader(destination, origin, returnDate)}\n${formatLeg(back)}`;

    return NextResponse.json({ reply, outbound, return: back });
  } catch (err) {
    return NextResponse.json({ reply: await replyText("search.failed", { reason: err instanceof Error ? err.message : String(err) }) });
  }
}

async function ensureConfigured() {
  if (!BASE_URL || !API_KEY) {
    return NextResponse.json({ reply: await replyText("search.not_configured") });
  }
  return null;
}

async function callSearch(origin: string, destination: string, date: string): Promise<FlightSearchResult & { error?: string }> {
  const res = await fetch(`${BASE_URL}/internal/travel-assistant/search`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-api-key": API_KEY! },
    body: JSON.stringify({ origin, destination, date }),
    cache: "no-store",
  });
  const data = (await res.json()) as FlightSearchResult & { error?: string };
  if (!res.ok && !data.error) {
    return { ...data, error: `HTTP ${res.status}` };
  }
  return data;
}

export const POST = guarded("staffOrBot", handlePOST);
