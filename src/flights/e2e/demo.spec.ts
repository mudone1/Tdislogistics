import { test, type Browser, type Locator, type Page } from "@playwright/test";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isoInDays, waitForLeg } from "./helpers";

// Feature demo (docs/flights/01 Stage 5). Records a paced walkthrough with a visible
// cursor and captions to docs/flights/demo/. Run with: npm run flights:demo
const OUT = join(__dirname, "..", "..", "..", "docs", "flights", "demo");
const SAMPLES = join(__dirname, "..", "..", "..", "docs", "flights", "samples");

const OVERLAY = `
  // Recreated whenever missing (hydration can replace the body).
  window.__demoEnsure = () => {
    if (document.getElementById("demo-cap")) return;
    const css = document.createElement("style");
    css.textContent = \`
      #demo-cursor{position:fixed;z-index:99999;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;
        background:rgba(255,255,255,.9);box-shadow:0 0 0 3px rgba(192,124,76,.9),0 4px 14px rgba(0,0,0,.45);pointer-events:none;
        transition:transform .12s ease;left:-40px;top:-40px}
      #demo-cursor.down{transform:scale(.7)}
      #demo-cap{position:fixed;z-index:99998;left:0;right:0;top:14px;margin:0 auto;width:fit-content;max-width:calc(100vw - 32px);box-sizing:border-box;
        background:rgba(7,26,39,.94);color:#fff;font:600 18px/1.35 Inter,system-ui,sans-serif;padding:12px 20px;border-radius:14px;
        border:1px solid rgba(217,160,107,.6);box-shadow:0 10px 30px rgba(0,0,0,.4);text-align:center;opacity:0;transition:opacity .3s}
      #demo-cap.on{opacity:1}
      @media (max-width:600px){#demo-cap{font-size:15px;padding:10px 14px}}
      #demo-cap b{color:#D9A06B}\`;
    document.head.appendChild(css);
    const c = document.createElement("div"); c.id = "demo-cursor"; document.body.appendChild(c);
    const cap = document.createElement("div"); cap.id = "demo-cap"; document.body.appendChild(cap);
  };
  addEventListener("DOMContentLoaded", () => window.__demoEnsure());
  {
    const cur = () => (window.__demoEnsure(), document.getElementById("demo-cursor"));
    addEventListener("mousemove", (e) => { const c = cur(); c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => cur().classList.add("down"), true);
    addEventListener("mouseup", () => cur().classList.remove("down"), true);
  }`;

async function caption(page: Page, html: string, hold = 1800) {
  await page.evaluate((h) => { (window as unknown as { __demoEnsure: () => void }).__demoEnsure(); const c = document.getElementById("demo-cap")!; c.innerHTML = h; c.classList.toggle("on", !!h); }, html);
  if (hold) await page.waitForTimeout(hold);
}

async function glide(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 28 });
  await page.waitForTimeout(250);
}
async function tap(page: Page, target: Locator, pause = 600) {
  await glide(page, target);
  await page.mouse.down(); await page.waitForTimeout(90); await page.mouse.up();
  await page.waitForTimeout(pause);
}
async function smoothScroll(page: Page, to: Locator | number) {
  await page.evaluate(async (y) => {
    const target = typeof y === "number" ? y : 0;
    const start = scrollY, t0 = performance.now(), dur = 900;
    await new Promise<void>((done) => {
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        scrollTo(0, start + (target - start) * e);
        k < 1 ? requestAnimationFrame(step) : done();
      };
      requestAnimationFrame(step);
    });
  }, typeof to === "number" ? to : await to.evaluate((e) => e.getBoundingClientRect().top + scrollY - 90));
}

async function record(browser: Browser, name: string, size: { width: number; height: number }, script: (page: Page) => Promise<void>) {
  mkdirSync(OUT, { recursive: true });
  // Warm the server first so the recording doesn't open on a loading screen.
  const warm = await browser.newPage();
  await warm.goto("/flight");
  await warm.close();
  const dir = join(OUT, ".tmp-" + name);
  const ctx = await browser.newContext({ viewport: size, recordVideo: { dir, size }, acceptDownloads: true, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: OVERLAY });
  const page = await ctx.newPage();
  // Title card instead of a blank white first frame.
  await page.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:#071a27;color:#fff;font:700 ${size.width > 600 ? 54 : 34}px Inter,system-ui,sans-serif;text-align:center">
    <div>TDIS Logistics<div style="font:500 ${size.width > 600 ? 22 : 16}px Inter,system-ui,sans-serif;color:#D9A06B;margin-top:10px">Feature demo · compare flights and get a quote</div></div></body>`);
  await page.waitForTimeout(2200);
  await script(page);
  await page.waitForTimeout(800);
  const video = page.video()!;
  await ctx.close();
  const target = join(OUT, `${name}.webm`);
  rmSync(target, { force: true });
  renameSync(await video.path(), target);
  rmSync(dir, { recursive: true, force: true });
}

test("desktop walkthrough", async ({ browser }) => {
  await record(browser, "tdis-flights-demo-desktop", { width: 1280, height: 800 }, async (page) => {
    await page.goto("/flight");
    await page.mouse.move(640, 300);
    await page.waitForTimeout(600);
    await caption(page, "<b>TDIS Logistics</b>: compare airline fares and get a quotation in seconds", 2600);

    const nl = page.getByPlaceholder(/Lagos to Abuja next Friday/);
    await caption(page, "Just say where you're going…", 0);
    await tap(page, nl, 300);
    await nl.pressSequentially("Lagos to Abuja on the 15th of January and return on the 20th for 2 adults and 1 child", { delay: 38 });
    await page.waitForTimeout(500);
    await tap(page, page.getByRole("button", { name: "Fill in" }), 200);
    await caption(page, "…and the form fills itself in, so you can check it", 2200);

    await caption(page, "Every airline is searched at once. Fares appear as each one answers", 0);
    await waitForLeg(page);
    await page.waitForTimeout(1600);
    await tap(page, page.getByRole("radio", { name: "Earliest" }), 900);
    await tap(page, page.getByRole("radio", { name: "Cheapest" }), 700);
    await caption(page, "Prices shown per adult, and for your whole party", 2200);

    await caption(page, "Pick your outbound flight…", 900);
    await tap(page, page.locator("button.fcard").first(), 1200);
    await waitForLeg(page);
    await caption(page, "…then your return", 900);
    await tap(page, page.locator("button.fcard").nth(1), 1400);
    await caption(page, "Your total, for 2 adults and 1 child, both ways", 2000);

    await tap(page, page.getByRole("button", { name: "Get quotation" }), 1200);
    const name = page.getByPlaceholder("Full name");
    await caption(page, "Add a name if you like. It stays on your device", 0);
    await tap(page, name, 200);
    await name.pressSequentially("Adaeze Okafor", { delay: 60 });
    await page.waitForTimeout(1200);
    await caption(page, "A branded quotation, Instagram-sized (1080 × 1350), ready for WhatsApp", 2600);
    const dl = page.waitForEvent("download");
    await tap(page, page.getByRole("button", { name: /Download PNG/ }), 400);
    await (await dl).saveAs(join(SAMPLES, "quotation-round-trip.png"));
    await caption(page, "Downloaded ✓", 1500);
    await tap(page, page.getByRole("button", { name: "Close" }), 600);

    await caption(page, "Or share <b>every option</b> in one image", 0);
    await smoothScroll(page, page.locator("#results"));
    await tap(page, page.getByRole("button", { name: /Download all options/ }), 1800);
    await caption(page, "Each airline's cheapest fare for both legs, side by side", 2800);
    const dl2 = page.waitForEvent("download");
    await tap(page, page.getByRole("button", { name: /Download PNG/ }), 400);
    await (await dl2).saveAs(join(SAMPLES, "all-options-round-trip.png"));
    await caption(page, "Downloaded ✓", 1400);
    await tap(page, page.getByRole("button", { name: "Close" }), 600);
    await caption(page, "<b>TDIS Logistics</b> · tdislogistics-sand.vercel.app/flight", 2400);
  });
});

test("phone walkthrough", async ({ browser }) => {
  await record(browser, "tdis-flights-demo-phone", { width: 390, height: 844 }, async (page) => {
    await page.goto("/flight");
    await page.mouse.move(195, 300);
    await caption(page, "On your phone, with the classic form", 2000);
    await smoothScroll(page, page.locator(".search-card"));
    await page.waitForTimeout(500);

    await tap(page, page.getByRole("button", { name: /^Destination airport/ }), 500);
    await page.getByLabel("Search airports").pressSequentially("Port", { delay: 90 });
    await page.waitForTimeout(700);
    await tap(page, page.getByRole("option").first(), 700);
    await page.getByLabel("Departure date").fill(isoInDays(9)); // the native date picker can't be recorded
    await page.waitForTimeout(700);
    await tap(page, page.locator(".pax-btn"), 600);
    await tap(page, page.getByRole("button", { name: "More Adults" }), 500);
    await tap(page, page.getByRole("button", { name: "Done" }), 500);
    await tap(page, page.getByRole("button", { name: "Search flights" }), 300);

    await caption(page, "Results stream in, airline by airline", 0);
    await waitForLeg(page);
    await page.waitForTimeout(1400);
    await tap(page, page.locator("button.fcard").first(), 1200);
    await caption(page, "Total for 2 adults, before you commit", 1800);
    await tap(page, page.getByRole("button", { name: "Get quotation" }), 1500);
    await caption(page, "", 0);
    await smoothScroll(page, 0);
    await page.evaluate(() => document.querySelector(".sheet")?.scrollTo({ top: 99999, behavior: "smooth" }));
    await page.waitForTimeout(1800);
    await caption(page, "Download or share straight to WhatsApp", 2200);
    const dl = page.waitForEvent("download");
    await tap(page, page.getByRole("button", { name: /Download PNG/ }), 400);
    await dl;
    await caption(page, "Downloaded ✓", 1600);
  });
});
