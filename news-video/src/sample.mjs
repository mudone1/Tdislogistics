// A test video from the live website's news and AI, made when the service starts
// with NEWS_VIDEO_SAMPLE=<website address>. Nothing is sent to WhatsApp: the
// words go to the log (public headlines only) and the film is made to prove
// that this server can. Take the variable away afterwards.
export async function sample(site, key, makeFilm, get = fetch, log = console.log) {
  const ask = async (path, body) => {
    const res = await get(`${site.replace(/\/+$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-internal-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(125_000) });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  const { stories = [] } = await ask("/api/assistant/aviation-news", { seen: [] });
  if (!stories.length) return log("[news-video] sample: no stories");
  stories.forEach((s, i) => log(`[news-video] sample story ${i + 1}: ${JSON.stringify({ title: s.title, source: s.source, summary: s.summary, publishedAt: s.publishedAt })}`));
  const { script } = await ask("/api/assistant/aviation-video", { stories });
  log(`[news-video] sample head: ${JSON.stringify({ date: script.date, grave: script.grave })}`);
  script.stories.forEach((s, i) => log(`[news-video] sample words ${i + 1}: ${JSON.stringify(s)}`));
  makeFilm(script);
}
