import { describe, expect, it } from "vitest";
import { NewsVideo, isPrivateChat, makeVideo, type VideoJob } from "./newsVideo";

const BOSS = "2348000000001@s.whatsapp.net";
const STORIES = [{ title: "A", source: "Paper One", url: "https://a.example", publishedAt: "2026-12-31T06:00:00Z", summary: "", meaning: "" }];
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42")]);
const flush = () => new Promise((r) => setTimeout(r, 5));

function setup(over: { url?: string | null; chat?: string | null; make?: () => Promise<Buffer>; sends?: boolean } = {}) {
  let job: VideoJob | null = null;
  const sent: { to: string; kind: string }[] = [];
  let made = 0;
  let now = new Date("2026-12-31T07:05:00Z");
  const video = new NewsVideo(
    {
      url: () => (over.url === undefined ? "http://video" : over.url),
      chat: () => (over.chat === undefined ? BOSS : over.chat),
      ready: () => true,
      send: async (to, p) => (over.sends === false ? false : (sent.push({ to, kind: p.kind }), true)),
      make: async () => (made++, over.make ? over.make() : MP4),
      now: () => now,
    },
    { load: () => job, save: (j) => void (job = j) }
  );
  return { video, sent, made: () => made, job: () => job, at: (iso: string) => void (now = new Date(iso)) };
}

describe("news video", () => {
  it("goes once to the private chat", async () => {
    const s = setup();
    s.video.add("2026-12-31", STORIES);
    await flush();
    await s.video.tick();
    expect(s.sent).toEqual([{ to: BOSS, kind: "video" }]);
    expect(s.made()).toBe(1);
  });
  it("never goes to a group, a broadcast or a channel", async () => {
    for (const chat of ["120363000000000000@g.us", "status@broadcast", "123@newsletter", "2348000000001-1600000000@g.us", "", null]) {
      expect(isPrivateChat(chat)).toBe(false);
      const s = setup({ chat });
      s.video.add("2026-12-31", STORIES);
      await flush();
      expect(s.made()).toBe(0);
      expect(s.sent).toEqual([]);
    }
    expect(isPrivateChat("99887766@lid")).toBe(true);
  });
  it("tries once more, then says so privately", async () => {
    const s = setup({ make: async () => { throw new Error("no"); } });
    s.video.add("2026-12-31", STORIES);
    await flush();
    expect(s.sent).toEqual([]);
    await s.video.tick();
    await s.video.tick();
    expect(s.made()).toBe(2);
    expect(s.sent).toEqual([{ to: BOSS, kind: "text" }]);
  });
  it("does nothing while switched off, nor with yesterday's stories", async () => {
    const off = setup({ url: null });
    off.video.add("2026-12-31", STORIES);
    await flush();
    expect(off.made()).toBe(0);
    const old = setup();
    old.at("2027-01-01T07:00:00Z");
    old.video.add("2026-12-31", STORIES);
    await flush();
    expect(old.made()).toBe(0);
  });
  it("makes one at a time", async () => {
    let finish = (_: Buffer) => {};
    const s = setup({ make: () => new Promise<Buffer>((r) => (finish = r)) });
    s.video.add("2026-12-31", STORIES);
    await s.video.tick();
    expect(s.made()).toBe(1);
    finish(MP4);
    await flush();
    expect(s.sent).toHaveLength(1);
  });
});

describe("the check after a start", () => {
  const up = (async () => Response.json({ ok: true })) as unknown as typeof fetch;
  const down = (async () => { throw new Error("refused"); }) as unknown as typeof fetch;
  it("says what would stop the video", async () => {
    expect(await setup().video.check(up)).toBe("video service reached, private chat saved");
    expect(await setup({ chat: "1@g.us" }).video.check(down)).toBe("video service NOT reached, private chat NOT saved");
    expect(await setup({ url: null }).video.check(up)).toBe("off");
  });
});

describe("makeVideo", () => {
  const service = (states: object[], file: Buffer = MP4) => {
    const asked: string[] = [];
    const get = (async (url: string) => {
      asked.push(new URL(url).pathname);
      if (url.endsWith("/aviation-video")) return Response.json({ script: { stories: [] } });
      if (url.endsWith("/videos")) return Response.json({ id: "x1" }, { status: 202 });
      if (url.endsWith("/file")) return new Response(new Uint8Array(file));
      return Response.json(states.length > 1 ? states.shift() : states[0]);
    }) as unknown as typeof fetch;
    return { asked, make: makeVideo("http://site", { waitMs: 1, limitMs: 200, get }) };
  };
  it("waits for the film", async () => {
    const s = service([{ state: "making" }, { state: "ready" }]);
    expect((await s.make("http://video", STORIES)).equals(MP4)).toBe(true);
    expect(s.asked).toEqual(["/api/assistant/aviation-video", "/videos", "/videos/x1", "/videos/x1", "/videos/x1/file"]);
  });
  it("fails on an error, a page instead of a film, or a wait too long", async () => {
    await expect(service([{ state: "failed", error: "no room" }]).make("http://video", STORIES)).rejects.toThrow("no room");
    await expect(service([{ state: "ready" }], Buffer.from("<html>sorry</html>")).make("http://video", STORIES)).rejects.toThrow("not a usable video");
    await expect(service([{ state: "making" }]).make("http://video", STORIES)).rejects.toThrow("too long");
  });
});
