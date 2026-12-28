import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { fetchStories, freshStories, newsMessage, newsPrompt, readPicks } from "@/modules/aviation-news/aviationNews";
import { clearOldLinks, shortLink } from "@/modules/aviation-news/shortLinks";
import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { seen: string[] } from the WhatsApp bot (internal key only): the day's
// aviation news worth sending, without the headlines already sent. message is
// null when there is nothing new.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { seen?: unknown };
  const seen = (Array.isArray(body.seen) ? body.seen : []).filter((t): t is string => typeof t === "string").slice(-60).map((t) => t.slice(0, 300));
  try {
    const stories = freshStories(await fetchStories(), seen);
    const picks = stories.length ? readPicks(await jsonCompletion([{ role: "user", content: newsPrompt(stories, seen) }]), stories) : [];
    const short = await Promise.all(picks.map(async (p) => ({ ...p, url: await shortLink(p.url) })));
    if (picks.length) await clearOldLinks();
    return Response.json({ message: picks.length ? newsMessage(short) : null, titles: picks.map((p) => p.title) });
  } catch (err) {
    console.error("[aviation-news] failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
