import { MAIN_APP_URL } from "./config";
import type { DailyReportResult } from "./dailyReport";
import { getBookingJobStatus, getBookingScreenshot } from "./assistantClient";
import { pdfToPngPages } from "./pdfHandler";
import type { DeskApi, DeskLogin, ReadResult, RebookLookup, RescheduleAsk, TicketRead } from "./bookingDesk";
import type { PnrOnSite } from "../../src/modules/booking-desk/rebookByHand";

// Website endpoints behind the booking desk, called with the internal key
// the website shares with connector-service (CONNECTOR_SERVICE_API_KEY).

function headers(): Record<string, string> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) throw new Error("CONNECTOR_SERVICE_API_KEY is not set on this service");
  return { "content-type": "application/json", "x-internal-api-key": key };
}

function connectorBase(): string {
  const domain = process.env.RAILWAY_SERVICE_CONNECTOR_SERVICE_URL;
  const base = process.env.CONNECTOR_SERVICE_URL || (domain ? `https://${domain}` : "");
  if (!base) throw new Error("No connector-service address on this service");
  return base;
}

async function json<T>(res: Response, what: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok && !(body && "status" in (body as object))) throw new Error(body?.error || `${what} returned HTTP ${res.status}`);
  if (!body) throw new Error(`${what} returned no data`);
  return body;
}

export const bookingDeskApi: DeskApi = {
  async read(text, departureTime, contactDefaults, changes, soldOutTimes, split) {
    const once = () =>
      fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/request`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ text, departureTime, contactDefaults, changes, soldOutTimes, split }),
        signal: AbortSignal.timeout(170_000), // Air Peace, Aero, Ibom and Arik search their portals for a booking (2026-12-22)
      });
    // A website hiccup (HTTP 5xx, or no answer) is tried once more before the
    // control room hears of it (TDIS, 2026-12-18).
    let res = await once().catch(() => null);
    if (!res || res.status >= 500) {
      console.warn(`[booking-desk] reader ${res ? `returned HTTP ${res.status}` : "didn't answer"}, trying again`);
      await new Promise((r) => setTimeout(r, 3000));
      res = await once();
    }
    return json<ReadResult>(res, "Booking request reader");
  },
  async check(request, picked) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/request`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ request, ...picked }),
      signal: AbortSignal.timeout(170_000), // Air Peace, Aero, Ibom and Arik search their portals for a booking (2026-12-22)
    });
    return json<ReadResult>(res, "Seat check");
  },
  async verification(input) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/verification`, { method: "POST", headers: headers(), body: JSON.stringify(input), signal: AbortSignal.timeout(30_000) });
    return json(res, "Overland verification");
  },
  async logins(airline) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/logins?airline=${encodeURIComponent(airline)}`, { headers: headers() });
    return (await json<{ logins: DeskLogin[] }>(res, "Staff logins")).logins;
  },
  async book(input) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/book`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await res.json().catch(() => null)) as { jobId?: string; status?: string; error?: string; lowBalance?: number } | null;
    return {
      refused: res.status === 400 || res.status === 409,
      ...(typeof body?.lowBalance === "number" ? { lowBalance: body.lowBalance } : {}),
      jobId: body?.jobId ?? "", status: body?.status ?? (res.ok ? "PENDING" : "FAILED"), error: body?.error ?? (res.ok ? undefined : `HTTP ${res.status}`) };
  },
  async paid(jobId) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/issued`, { method: "POST", headers: headers(), body: JSON.stringify({ paidJobId: jobId }), signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  },
  async rebookOf(pnr) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/rebook?pnr=${encodeURIComponent(pnr)}`, { headers: headers(), signal: AbortSignal.timeout(30_000) });
    return json<RebookLookup>(res, "Rebook lookup");
  },
  async pnrOnSite(input) {
    const res = await fetch(`${connectorBase()}/internal/rebook/read-pnr`, { method: "POST", headers: headers(), body: JSON.stringify(input), signal: AbortSignal.timeout(6 * 60_000) });
    const body = (await res.json().catch(() => null)) as (PnrOnSite & { error?: string }) | null;
    if (!res.ok || !body?.state) throw new Error(body?.error || `Reading the PNR returned HTTP ${res.status}`);
    return body;
  },
  async cancel(jobId) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/cancel`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jobId }),
      signal: AbortSignal.timeout(15_000),
    });
    return (await json<{ cancelled: boolean }>(res, "Cancel booking")).cancelled;
  },
  async job(jobId) {
    const job = await getBookingJobStatus(jobId);
    return {
      status: job.status,
      securityCheck: job.securityCheck ?? null,
      result: job.result
        ? {
            pnr: job.result.pnr ?? null,
            totalPayable: job.result.totalPayable ?? null,
            currency: job.result.currency ?? null,
            hasScreenshot: !!job.result.hasScreenshot,
            screenshotUrl: job.result.screenshotUrl ?? null,
            screenshot2Url: job.result.screenshot2Url ?? null,
            timeLimit: job.result.timeLimit ?? null,
          }
        : undefined,
      error: job.error ? { message: job.error.message, detail: job.error.detail } : undefined,
    };
  },
  screenshot: (url) => getBookingScreenshot(url),
  async readPnr(media) {
    let png = media.buffer;
    let mime = media.mimeType;
    if (/pdf/i.test(mime)) {
      png = (await pdfToPngPages(media.buffer, 1))[0];
      mime = "image/png";
    }
    if (!png) return null;
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/issued`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ image: `data:${mime};base64,${png.toString("base64")}`, readOnly: true }),
      signal: AbortSignal.timeout(75_000),
    });
    const body = (await res.json().catch(() => null)) as {
      pnr?: string;
      airline?: string | null;
      surnames?: string[];
      flights?: TicketRead["flights"];
      amount?: number | null;
    } | null;
    return body?.pnr ? { pnr: body.pnr, airline: body.airline ?? null, surnames: body.surnames ?? [], flights: body.flights ?? [], amount: body.amount ?? null } : null;
  },
  async readNames(media) {
    let png = media.buffer;
    let mime = media.mimeType;
    if (/pdf/i.test(mime)) {
      png = (await pdfToPngPages(media.buffer, 1))[0];
      mime = "image/png";
    }
    if (!png) return [];
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/names`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ image: `data:${mime};base64,${png.toString("base64")}` }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await res.json().catch(() => null)) as { names?: string[] } | null;
    return Array.isArray(body?.names) ? body!.names.filter((n) => typeof n === "string" && n.trim()) : [];
  },
  async readReschedule(text, earlier) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/reschedule`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ text, earlier: earlier ?? undefined }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => null)) as (RescheduleAsk & { error?: string }) | null;
    if (!res.ok || !body?.date) throw new Error(body?.error || `Reading the change returned HTTP ${res.status}`);
    return { origin: body.origin, destination: body.destination, date: body.date, time: body.time, sameTime: body.sameTime ?? false, leg: body.leg };
  },
  async airlineOf(pnr) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/issued?pnr=${encodeURIComponent(pnr)}`, { headers: headers(), signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => null)) as { airline?: string | null } | null;
    return body?.airline ?? null;
  },
  async forgetSessions(input) {
    await fetch(`${connectorBase()}/internal/sessions/forget`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
  },
  async offShift(input) {
    const res = await fetch(`${connectorBase()}/internal/logins/off-shift`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Off-shift returned HTTP ${res.status}`);
  },

  async craneDailyReport(day) {
    const res = await fetch(`${connectorBase()}/internal/crane/daily-report`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(day ? { day } : {}),
      signal: AbortSignal.timeout(25 * 60_000), // four portals, each waiting its turn
    });
    const body = (await res.json().catch(() => null)) as (DailyReportResult & { error?: string }) | null;
    if (!res.ok || !body) throw new Error(body?.error || `Daily Report returned HTTP ${res.status}`);
    return body;
  },

  async craneBalanceUpdate(chatJid?: string, channelId?: string) {
    // With the chat: the connector answers at once and sends the message to
    // the chat itself when every airline is read (TDIS, 2026-12-23).
    const res = await fetch(`${connectorBase()}/internal/crane/balance-update`, {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify(chatJid ? { chatJid, channelId } : {}),
      signal: AbortSignal.timeout(chatJid ? 30_000 : 10 * 60_000),
    });
    const body = (await res.json().catch(() => null)) as { text?: string; queued?: boolean; error?: string } | null;
    if (body?.queued) return null;
    if (!res.ok || !body?.text) throw new Error(body?.error || `Balance update returned HTTP ${res.status}`);
    return body.text;
  },

  async craneSignInAlerts() {
    const res = await fetch(`${connectorBase()}/internal/crane/signin-alerts`, { method: "POST", headers: headers(), signal: AbortSignal.timeout(20_000) });
    const body = (await res.json().catch(() => null)) as { error?: string; alerts?: { name: string; since: string; reason: string; message?: string }[] } | null;
    if (!res.ok) throw new Error(body?.error || `Airline sign-in check returned HTTP ${res.status}`);
    return body?.alerts ?? [];
  },

  async usfQuote(input) {
    const res = await fetch(`${connectorBase()}/internal/vars/usf-quote`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(5 * 60_000),
    });
    const body = (await res.json().catch(() => null)) as { error?: string; legs?: { route: string; date: string; lines: string[]; noPromo: boolean }[] } | null;
    if (!res.ok || !body?.legs?.length) throw new Error(body?.error || `USF quote returned HTTP ${res.status}`);
    return { legs: body.legs };
  },

  async reschedule(input) {
    const res = await fetch(`${connectorBase()}/internal/vars/reschedule`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10 * 60_000),
    });
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      status?: "quote" | "done" | "mail" | "free" | "choose" | "noseat";
      cabin?: "ECONOMY" | "BUSINESS";
      flight?: string;
      seats?: number;
      times?: string[];
      date?: string;
      oldFlight?: string;
      newFlight?: string;
      amount?: number;
      screenshot?: string | null;
      lastName?: string | null;
      lastNames?: string[];
      flights?: string[];
      route?: string | null;
      time?: string | null;
    } | null;
    if (!res.ok || !body?.status) throw new Error(body?.error || `Reschedule returned HTTP ${res.status}`);
    if (body.status === "choose") return { status: "choose", times: body.times ?? [], date: body.date ?? "", route: body.route ?? "" };
    if (body.status === "noseat") return { status: "noseat", cabin: body.cabin ?? "ECONOMY", flight: body.flight ?? "", seats: body.seats ?? 1 };
    if (body.status === "free") return { status: "free", oldFlight: body.oldFlight ?? "", newFlight: body.newFlight ?? "" };
    if (body.status === "mail") return { status: "mail", lastName: body.lastName ?? null, lastNames: body.lastNames ?? [], flights: body.flights ?? [], route: body.route ?? null, time: body.time ?? null };
    return { status: body.status, amount: body.amount ?? 0, screenshot: body.screenshot ? Buffer.from(body.screenshot, "base64") : null };
  },
  async openTicket(input) {
    // Straight to connector-service: it takes about a minute, past the website's limit.
    const res = await fetch(`${connectorBase()}/internal/valuejet/open-ticket`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10 * 60_000), // waits behind that login's other jobs
    });
    const body = (await res.json().catch(() => null)) as { error?: string; pnr?: string; screenshot?: string | null; flightsCancelled?: string[] } | null;
    if (!res.ok || !body) throw new Error(body?.error || `Open ticket returned HTTP ${res.status}`);
    return { pnr: body.pnr ?? input.pnr, flights: body.flightsCancelled ?? [], screenshot: body.screenshot ? Buffer.from(body.screenshot, "base64") : null };
  },
};
