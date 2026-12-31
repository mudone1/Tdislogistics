import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { crashFeedUrls, crashPrompt, crashStories, fetchStories, freshStories, newsMessage, newsPrompt, readCrashes, readPicks, type PickedStory } from "@/modules/aviation-news/aviationNews";
import { datedStories } from "@/modules/aviation-news/storyDate";
import { clearOldLinks, shortLink } from "@/modules/aviation-news/shortLinks";
import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

export const maxDuration = 120;
// Finding the real publication dates; the AI gets up to 48 seconds after it.
const DATES_MS = 35_000;
export const dynamic = "force-dynamic";

const strings = (v: unknown, keep: number) => (Array.isArray(v) ? v : []).filter((t): t is string => typeof t === "string").slice(-keep).map((t) => t.slice(0, 300));

async function message(picks: PickedStory[], urgent: boolean): Promise<string | null> {
  if (!picks.length) return null;
  const short = await Promise.all(picks.map(async (p) => ({ ...p, url: await shortLink(p.url) })));
  await clearOldLinks();
  return newsMessage(short, new Date(), urgent);
}

// POST { seen: string[] } from the WhatsApp bot (internal key only): the day's
// Nigerian aviation news, without what was already sent. message is null when
// there is nothing new; "stories" is the full data, kept for the video. { urgent: true } asks only for a plane crash not yet
// sent, anywhere in the world; "looked" goes back and forth so that the AI
// judges each headline once. The answer repeats urgent, so the bot knows it was understood.
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { seen?: unknown; urgent?: unknown; looked?: unknown };
  const urgent = body.urgent === true;
  const seen = strings(body.seen, 600);
  // Public headlines only, so Google's free plan may read them too.
  const ask = (prompt: string) => jsonCompletion([{ role: "user", content: prompt }], [{ role: "user", content: prompt }]);
  try {
    if (urgent) {
      const stories = crashStories(await fetchStories(crashFeedUrls()), seen, strings(body.looked, 400));
      const crashes = stories.length ? readCrashes(await ask(crashPrompt(stories, seen)), stories, seen) : [];
      return Response.json({ message: await message(crashes, true), urgent, titles: crashes.flatMap((c) => [c.title, c.record]), looked: stories.map((s) => s.title) });
    }
    // By the feeds' dates first, then again by the real ones.
    const found = freshStories(await fetchStories(), seen);
    const dated = await datedStories(found, DATES_MS);
    const stories = freshStories(dated, seen);
    console.log(`[aviation-news] ${found.length} stories, ${dated.length} with a confirmed date, ${stories.length} from the last 48 hours`);
    const picks = stories.length ? readPicks(await ask(newsPrompt(stories, seen)), stories) : [];
    return Response.json({ message: await message(picks, false), urgent, titles: picks.map((p) => p.title), stories: picks });
  } catch (err) {
    console.error("[aviation-news] failed:", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
