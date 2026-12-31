// Makes one video: node src/render.mjs script.json out.mp4
// Runs as its own process, so the server stops it by ending it.
import { spawn } from "node:child_process";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import { sound } from "./sound.mjs";
import { FPS, length } from "./timing.mjs";

const DRAWERS = Number(process.env.NEWS_VIDEO_DRAWERS) || 4;
const MAX_BYTES = 15 * 1024 * 1024;

export async function render(script, file, log = console.log) {
  const frames = Math.round(length(script) * FPS), wav = `${file}.wav`;
  writeFileSync(wav, sound(script));
  // The most that stays under 15 MB, and never more than a phone needs.
  const kbps = Math.min(3000, Math.floor((13.5 * 8 * 1024 * 1024) / 1000 / length(script)) - 160);
  const ffmpeg = spawn(process.env.FFMPEG || "ffmpeg", [
    "-y", "-loglevel", "error",
    "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-i", wav,
    "-vf", "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`,
    "-profile:v", "high", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", file,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let trouble = ""; ffmpeg.stderr.on("data", (d) => (trouble += d));
  const ended = new Promise((ok, no) => { ffmpeg.on("error", no); ffmpeg.on("close", (code) => (code ? no(new Error(`ffmpeg ended with ${code}: ${trouble.slice(-500)}`)) : ok())); });
  ended.catch(() => {}); // seen below, or by the write that fails first
  ffmpeg.stdin.on("error", () => {});

  // Several browsers draw side by side and the pictures are joined in order:
  // one alone took over 4 minutes on Railway.
  const browsers = [];
  try {
    const url = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "../page/reel.html")).href;
    const pages = await Promise.all(Array.from({ length: DRAWERS }, async () => {
      const browser = await chromium.launch({ args: ["--allow-file-access-from-files", "--force-color-profile=srgb"] });
      browsers.push(browser);
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      page.on("pageerror", (e) => (trouble += ` page: ${e.message}`));
      await page.goto(url);
      await page.evaluate((s) => window.setup(s), script);
      return page;
    }));
    const started = Date.now();
    const shoot = async (page, i) => {
      await page.evaluate((t) => window.draw(t), i / FPS);
      return page.screenshot({ type: "jpeg", quality: 93 });
    };
    for (let i = 0; i < frames && ffmpeg.exitCode === null; i += pages.length) {
      const shots = await Promise.all(pages.flatMap((page, n) => (i + n < frames ? [shoot(page, i + n)] : [])));
      if (i && Math.floor(i / 300) !== Math.floor((i - pages.length) / 300)) log(`[news-video] ${i} of ${frames} frames, ${Math.round((Date.now() - started) / 1000)} s`);
      for (const shot of shots) if (!ffmpeg.stdin.write(shot)) await Promise.race([new Promise((ok) => ffmpeg.stdin.once("drain", ok)), ended]);
    }
    ffmpeg.stdin.end();
    await ended;
    const bytes = statSync(file).size;
    if (bytes > MAX_BYTES) throw new Error(`the video is ${(bytes / 1048576).toFixed(1)} MB, over 15 MB`);
    log(`[news-video] ${frames} frames, ${length(script)} s, ${(bytes / 1048576).toFixed(1)} MB in ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    if (ffmpeg.exitCode === null) ffmpeg.kill();
    rmSync(wav, { force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  render(JSON.parse(readFileSync(process.argv[2], "utf8")), process.argv[3]).then(() => process.exit(0), (err) => { console.error("[news-video]", err.message); process.exit(1); });
}
