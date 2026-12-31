// The news-video service: takes a script, makes the video in a separate
// process, one at a time, and hands the file over once. Only TDIS's own
// services may ask (the internal key they already share).
//   POST /videos {script} -> 202 {id}, or 409 while another is being made
//   GET  /videos/:id      -> {state: "making" | "ready" | "failed", error?}
//   GET  /videos/:id/file -> the MP4
import { spawn } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sample } from "./sample.mjs";

const LIMIT_MS = 10 * 60_000;
const KEEP_MS = 60 * 60_000;
const MAX_BODY = 100_000;

const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
/** Only a script of the expected shape and size is drawn. */
export function goodScript(s) {
  return !!s && text(s.date, 40) && typeof s.grave === "boolean" && Array.isArray(s.stories) && s.stories.length >= 1 && s.stories.length <= 8 &&
    s.stories.every((x) => x && Array.isArray(x.headline) && x.headline.length >= 1 && x.headline.length <= 2 && x.headline.every((l) => text(l, 23)) &&
      Array.isArray(x.detail) && x.detail.length <= 2 && x.detail.every((l) => text(l, 46)) && text(x.source, 80) && x.visual && text(x.visual.type, 30));
}

const runRender = (scriptFile, out) => spawn(process.execPath, [fileURLToPath(new URL("./render.mjs", import.meta.url)), scriptFile, out], { stdio: ["ignore", "inherit", "pipe"], detached: process.platform !== "win32" });

export function makeServer({ key, run = runRender, limitMs = LIMIT_MS }) {
  let job = null; // the latest only
  const allowed = (req) => { const given = String(req.headers["x-internal-api-key"] ?? ""); return !!key && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key)); };
  const reply = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const forget = (j) => { rmSync(j.dir, { recursive: true, force: true }); if (job === j) job = null; };

  function start(script) {
    if (job) forget(job);
    const dir = mkdtempSync(join(tmpdir(), "news-video-")), j = (job = { id: randomUUID(), dir, file: join(dir, "news.mp4"), state: "making" });
    writeFileSync(join(dir, "script.json"), JSON.stringify(script));
    const child = run(join(dir, "script.json"), j.file);
    let trouble = "";
    child.stderr?.on("data", (d) => (trouble = (trouble + d).slice(-600)));
    // The browser and ffmpeg end with it: they share its process group.
    const timer = setTimeout(() => { trouble = "stopped: it took longer than 10 minutes"; try { process.platform === "win32" ? child.kill("SIGKILL") : process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }, limitMs);
    const finish = (error) => { if (j.state !== "making") return; clearTimeout(timer); j.state = error ? "failed" : "ready"; j.error = error; console.log(`[news-video] ${j.state}${error ? `: ${error}` : ""}`); setTimeout(() => forget(j), KEEP_MS).unref(); };
    child.on("error", (e) => finish(e.message));
    child.on("close", (code) => finish(code === 0 ? undefined : trouble.trim() || `ended with ${code}`));
    return j;
  }

  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    if (pathname === "/internal/health") return reply(res, 200, { ok: true });
    if (!allowed(req)) return reply(res, 401, { error: "Unauthorized" });
    if (req.method === "POST" && pathname === "/videos") {
      let body = "";
      req.on("data", (d) => { body += d; if (body.length > MAX_BODY) req.destroy(); });
      req.on("end", () => {
        let script; try { script = JSON.parse(body).script; } catch { /* refused below */ }
        if (!goodScript(script)) return reply(res, 400, { error: "Not a usable script" });
        if (job?.state === "making") return reply(res, 409, { error: "Another video is being made" });
        reply(res, 202, { id: start(script).id });
      });
      return;
    }
    const [, id, file] = /^\/videos\/([\w-]+)(\/file)?$/.exec(pathname) ?? [];
    if (req.method !== "GET" || !id || job?.id !== id) return reply(res, 404, { error: "Not found" });
    if (!file) return reply(res, 200, { state: job.state, error: job.error });
    if (job.state !== "ready") return reply(res, 409, { error: "Not ready" });
    const video = readFileSync(job.file);
    res.writeHead(200, { "content-type": "video/mp4", "content-length": video.length }); res.end(video);
  });
  return Object.assign(server, { make: (script) => { if (!goodScript(script)) throw new Error("Not a usable script"); if (job?.state === "making") throw new Error("Another video is being made"); return start(script).id; } });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.CONNECTOR_SERVICE_API_KEY ?? "", port = Number(process.env.PORT) || 4300;
  // "::" because Railway's private network is IPv6.
  const server = makeServer({ key });
  server.listen(port, "::", () => console.log(`[news-video] listening on ${port}${key ? "" : " (CONNECTOR_SERVICE_API_KEY not set: every request is refused)"}`));
  const site = process.env.NEWS_VIDEO_SAMPLE;
  if (site) sample(site, key, server.make).catch((err) => console.error("[news-video] sample failed:", err.message));
}
