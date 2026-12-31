import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { goodScript, makeServer } from "../src/server.mjs";
import { sample } from "../src/sample.mjs";
import { RATE, sound } from "../src/sound.mjs";
import { END, INTRO, STORY, length } from "../src/timing.mjs";

const story = { headline: ["Sample Air to fly Lagos", "to Enugu"], detail: ["Daily flights start on 15 January"], source: "Paper One", visual: { type: "plain_sky" } };
const script = { date: "31 December 2026", grave: false, stories: [story, story] };

test("the page and the sound use the same lengths", () => {
  assert.match(readFileSync(new URL("../page/reel.js", import.meta.url), "utf8"), new RegExp(`INTRO = ${INTRO}, STORY = ${STORY}, END = ${END},`));
  assert.equal(length(script), 15);
  assert.equal(length({ ...script, grave: true }), 11); // no end card
});

test("the sound is as long as the video, and much quieter for a crash", () => {
  const peak = (w) => { let p = 0; for (let i = 44; i < w.length; i += 2) p = Math.max(p, Math.abs(w.readInt16LE(i))); return p; };
  const loud = sound(script), quiet = sound({ ...script, grave: true });
  assert.equal(loud.length, 44 + 15 * RATE * 4);
  assert.equal(quiet.length, 44 + 11 * RATE * 4);
  assert.ok(peak(quiet) * 4 < peak(loud));
});

test("only a script of the right shape is taken", () => {
  assert.ok(goodScript(script));
  for (const bad of [null, {}, { ...script, stories: [] }, { ...script, stories: Array(9).fill(story) }, { ...script, stories: [{ ...story, headline: ["This line is much too long to fit"] }] }]) assert.ok(!goodScript(bad));
});

test("the server: key, one at a time, then the file", async () => {
  const jobs = [];
  const run = (_s, out) => { const child = new EventEmitter(); child.kill = () => child.emit("close", 1); jobs.push({ child, out }); return child; };
  const server = makeServer({ key: "test-key", run }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`, headers = { "x-internal-api-key": "test-key" };
  const post = () => fetch(`${base}/videos`, { method: "POST", headers, body: JSON.stringify({ script }) });
  try {
    assert.equal((await fetch(`${base}/internal/health`)).status, 200);
    assert.equal((await fetch(`${base}/videos`, { method: "POST", body: "{}" })).status, 401);
    const { id } = await (await post()).json();
    assert.equal((await post()).status, 409);
    assert.equal((await fetch(`${base}/videos/${id}/file`, { headers })).status, 409);
    writeFileSync(jobs[0].out, "film"); jobs[0].child.emit("close", 0);
    assert.equal((await (await fetch(`${base}/videos/${id}`, { headers })).json()).state, "ready");
    assert.equal(await (await fetch(`${base}/videos/${id}/file`, { headers })).text(), "film");
    const second = await (await post()).json(); jobs[1].child.emit("close", 1);
    assert.equal((await (await fetch(`${base}/videos/${second.id}`, { headers })).json()).state, "failed");
  } finally { server.close(); }
});

test("the sample asks the website for the stories, then the words", async () => {
  const asked = [], lines = [], films = [];
  const get = async (url, o) => { asked.push([new URL(url).pathname, JSON.parse(o.body)]); return Response.json(url.endsWith("video") ? { script } : { stories: [{ title: "A" }] }); };
  await sample("http://site/", "test-key", (s) => films.push(s), get, (l) => lines.push(l));
  assert.deepEqual(asked, [["/api/assistant/aviation-news", { seen: [] }], ["/api/assistant/aviation-video", { stories: [{ title: "A" }] }]]);
  assert.deepEqual(films, [script]);
  assert.ok(!lines.join().includes("test-key"));
});
