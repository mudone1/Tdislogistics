import { MAIN_APP_URL } from "./config";

// "ai usage" and "ai limit 400" in the control room (TDIS, 2026-12-30).

/** { limit: null } to show today's use, { limit: 400 } to change the limit, null when it's neither. */
export function parseAiUsageCommand(text: string): { limit: number | null } | null {
  const m = /^\s*(?:@\S+\s+)?ai\s+(?:(usage|use)|limit(?:\s+(?:to\s+)?(\d[\d,]{0,6}))?)\s*[?.!]?\s*$/i.exec(text);
  if (!m) return null;
  return { limit: m[2] ? Number(m[2].replace(/,/g, "")) : null };
}

export async function aiUsageReply(limit: number | null): Promise<string> {
  const failed = "The AI usage couldn't be read just now. Please try again in a minute.";
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) return failed;
  try {
    const res = await fetch(`${MAIN_APP_URL}/api/assistant/ai-usage`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-api-key": key },
      body: JSON.stringify(limit === null ? {} : { limit }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => null)) as { text?: string } | null;
    return res.ok && body?.text ? body.text : failed;
  } catch (err) {
    console.error("[ai-usage] command failed:", err);
    return failed;
  }
}
