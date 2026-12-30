import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { usageCommand } from "@/modules/travel-assistant/ai/aiUsage";
import { freeGoogleLine } from "@/modules/travel-assistant/ai/llmClient";

export const dynamic = "force-dynamic";

// POST { limit?: number } from the bot, for "ai usage" and "ai limit 400" in
// the control room (TDIS, 2026-12-30). Returns { text } to post.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { limit?: unknown };
  try {
    const [text, freeKey] = await Promise.all([usageCommand(body.limit == null ? null : Number(body.limit)), body.limit == null ? freeGoogleLine() : null]);
    return Response.json({ text: freeKey ? `${text}\n\n${freeKey}` : text });
  } catch (err) {
    console.error("[ai-usage] command failed:", err);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
