import { MAIN_APP_URL } from "./config";
import { getBookingJobStatus, getBookingScreenshot } from "./assistantClient";
import type { DeskApi, DeskLogin, ReadResult } from "./bookingDesk";

// Website endpoints behind the booking desk, called with the internal key
// the website shares with connector-service (CONNECTOR_SERVICE_API_KEY).

function headers(): Record<string, string> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) throw new Error("CONNECTOR_SERVICE_API_KEY is not set on this service");
  return { "content-type": "application/json", "x-internal-api-key": key };
}

async function json<T>(res: Response, what: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok && !(body && "status" in (body as object))) throw new Error(body?.error || `${what} returned HTTP ${res.status}`);
  if (!body) throw new Error(`${what} returned no data`);
  return body;
}

export const bookingDeskApi: DeskApi = {
  async read(text, departureTime) {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/booking-desk/request`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ text, departureTime }),
      signal: AbortSignal.timeout(90_000),
    });
    return json<ReadResult>(res, "Booking request reader");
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
    const body = (await res.json().catch(() => null)) as { jobId?: string; status?: string; error?: string } | null;
    return { jobId: body?.jobId ?? "", status: body?.status ?? (res.ok ? "PENDING" : "FAILED"), error: body?.error ?? (res.ok ? undefined : `HTTP ${res.status}`) };
  },
  async job(jobId) {
    const job = await getBookingJobStatus(jobId);
    return {
      status: job.status,
      result: job.result
        ? {
            pnr: job.result.pnr ?? null,
            totalPayable: job.result.totalPayable ?? null,
            currency: job.result.currency ?? null,
            hasScreenshot: !!job.result.hasScreenshot,
            screenshotUrl: job.result.screenshotUrl ?? null,
          }
        : undefined,
      error: job.error ? { message: job.error.message, detail: job.error.detail } : undefined,
    };
  },
  screenshot: (url) => getBookingScreenshot(url),
};
