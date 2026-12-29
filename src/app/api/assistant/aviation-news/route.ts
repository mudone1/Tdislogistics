import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { fetchStories, freshStories, newsMessage, newsPrompt, readPicks, urgentStories, withAccidents, type PickedStory } from "@/modules/aviation-news/aviationNews";
import { clearOldLinks, shortLink } from "@/modules/aviation-news/shortLinks";
import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { seen: string[] } from the WhatsApp bot (internal key only): the day's
// aviation news worth sending, without the headlines already sent. message is
// null when there is nothing new. { urgent: true } asks only for news that
// can't wait for the morning; the answer repeats urgent, so the bot knows it was understood.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { seen?: unknown; urgent?: unknown };
  const urgent = body.urgent === true;
  const seen = (Array.isArray(body.seen) ? body.seen : []).filter((t): t is string => typeof t === "string").slice(-60).map((t) => t.slice(0, 300));
  try {
    const fresh = freshStories(await fetchStories(), seen);
    const stories = urgent ? urgentStories(fresh, seen) : fresh;
    let picks: PickedStory[] = [];
    if (stories.length) {
      let failed: unknown = null;
      try {
        picks = readPicks(await jsonCompletion([{ role: "user", content: newsPrompt(stories, seen, urgent) }]), stories);
      } catch (err) {
        failed = err;
      }
      picks = withAccidents(picks, stories, seen);
      // An accident goes out even when the AI doesn't answer.
      if (failed && !picks.length) throw failed;
    }
    const short = await Promise.all(picks.map(async (p) => ({ ...p, url: await shortLink(p.url) })));
    if (picks.length) await clearOldLinks();
    return Response.json({ message: picks.length ? newsMessage(short, new Date(), urgent) : null, urgent, titles: picks.map((p) => p.title) });
  } catch (err) {
    console.error("[aviation-news] failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
