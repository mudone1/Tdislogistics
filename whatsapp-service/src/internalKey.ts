import { MAIN_APP_URL } from "./config";

// The website's assistant addresses only answer signed-in staff or this bot,
// which proves itself with the key it shares with the website and
// connector-service (CONNECTOR_SERVICE_API_KEY).

export function internalKey(): Record<string, string> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  return key ? { "x-internal-api-key": key } : {};
}

/** Startup check, visible in the deploy logs: does the website accept this key? */
export async function checkInternalKey(tries = 6, waitMs = 30_000): Promise<string> {
  if (!process.env.CONNECTOR_SERVICE_API_KEY) return "missing: CONNECTOR_SERVICE_API_KEY is not set on this service";
  let answer = "";
  // The website can be a minute behind this service after a push.
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/key-check`, { headers: internalKey(), signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (res?.ok) return "accepted";
    answer = res?.status === 401 ? "REFUSED: not the website's key" : `no answer from the website (${res ? `HTTP ${res.status}` : "unreachable"})`;
  }
  return answer;
}
