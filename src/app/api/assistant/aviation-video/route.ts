import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { videoScript, type VideoSource } from "@/modules/aviation-news/videoScript";
import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

export const maxDuration = 120; // two AI turns of up to 48 seconds
export const dynamic = "force-dynamic";

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

// POST { stories } from the WhatsApp bot (internal key only): the words and
// pictures of the daily news video, from the stories of the morning's text.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => null)) as { stories?: unknown } | null;
  const stories: VideoSource[] = (Array.isArray(body?.stories) ? body.stories : [])
    .map((s: Record<string, unknown> | null) => ({ title: text(s?.title, 300), source: text(s?.source, 80), summary: text(s?.summary, 600) }))
    .filter((s) => s.title);
  if (!stories.length) return Response.json({ error: "No stories" }, { status: 400 });
  try {
    // Public headlines only, so the Gemini fallback may read them too.
    const script = await videoScript(stories, (prompt) => jsonCompletion([{ role: "user", content: prompt }], [{ role: "user", content: prompt }]));
    return Response.json({ script });
  } catch (err) {
    console.error("[news-video] script failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
