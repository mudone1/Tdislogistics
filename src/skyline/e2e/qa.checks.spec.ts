import { expect, test } from "@playwright/test";
import { mainHost, cardFare, expectedTotal, horizontalOverflow, isoInDays, resultsUrl, waitForLeg, type Pax } from "./helpers";

// docs/skyline/01 §9 checks that don't need a phone: prices, validation, layout
// widths, airline failures, keyboard use.

test.describe("prices (docs/skyline/01 §9)", () => {
  const cases: { name: string; pax: Pax; round?: boolean }[] = [
    { name: "1 adult", pax: { a: 1 } },
    { name: "2 adults", pax: { a: 2 } },
    { name: "2 adults + 1 child", pax: { a: 2, c: 1 } },
    { name: "2 adults + 1 child + 1 infant", pax: { a: 2, c: 1, i: 1 } },
    { name: "round trip × 3 adults", pax: { a: 3 }, round: true },
  ];
  for (const c of cases) {
    test(c.name, async ({ page }) => {
      await page.goto(resultsUrl("ABV", "LOS", isoInDays(7), c.pax, c.round ? isoInDays(12) : undefined));
      await waitForLeg(page);
      const fares = [await cardFare(page)];
      await page.locator("button.fcard").first().click();
      if (c.round) {
        await waitForLeg(page);
        fares.push(await cardFare(page));
        await page.locator("button.fcard").first().click();
      }
      const want = expectedTotal(fares, c.pax);
      await expect(page.locator(".sumbar .tot")).toHaveText(`₦${want.toLocaleString("en-US")}`);
      await page.getByRole("button", { name: "Get quotation" }).click();
      const rows = await page.locator(".breakdown .l:not(.t)").allInnerTexts();
      const sum = rows.filter((t) => t.includes("@")).reduce((s, t) => s + Number(t.split(/\t|\n/).pop()!.replace(/[^\d]/g, "")), 0);
      expect(sum).toBe(want);
      await expect(page.locator(".breakdown .l.t")).toContainText(`₦${want.toLocaleString("en-US")}`);
    });
  }
});

test.describe("validation", () => {
  test("same airport for departure and destination", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Destination airport/ }).click();
    await page.getByLabel("Search airports").fill("Abuja");
    await page.keyboard.press("Enter");
    await page.getByLabel("Departure date").fill(isoInDays(3));
    await page.getByRole("button", { name: "Search flights" }).click();
    // Either the picker refused Abuja, or the search is blocked with a message.
    const sameCity = await page.getByRole("button", { name: "Destination airport: Abuja" }).count();
    if (sameCity) await expect(page.locator(".form-err")).toContainText("can't be the same");
    expect(page.url()).not.toContain("from=");
  });

  test("past departure date", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Destination airport/ }).click();
    await page.getByLabel("Search airports").fill("Lagos");
    await page.keyboard.press("Enter");
    await page.getByLabel("Departure date").fill(isoInDays(-2));
    await page.getByRole("button", { name: "Search flights" }).click();
    await expect(page.locator(".form-err")).toContainText("in the past");
    expect(page.url()).not.toContain("from=");
  });

  test("return before departure is corrected to the departure date", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "Round trip" }).click();
    await page.getByLabel("Departure date").fill(isoInDays(10));
    await page.getByLabel("Return date").fill(isoInDays(5));
    await expect(page.getByLabel("Return date")).toHaveValue(isoInDays(10));
  });

  test("infants can't outnumber adults; at most 9 seats", async ({ page }) => {
    await page.goto("/");
    await page.locator(".pax-btn").click();
    const pax = page.getByRole("dialog", { name: "Passengers" });
    await pax.getByRole("button", { name: "More Infants" }).click();
    await expect(pax.getByRole("button", { name: "More Infants" })).toBeDisabled();
    for (let i = 0; i < 7; i++) await pax.getByRole("button", { name: "More Adults" }).click();
    await expect(pax.getByRole("button", { name: "More Adults" })).toBeDisabled(); // 8 adults + 1 infant = 9
    await expect(pax.getByRole("button", { name: "More Children" })).toBeDisabled();
  });

  test("a tampered results link doesn't search", async ({ page }) => {
    await page.goto(resultsUrl("ABV", "ABV", isoInDays(3), { a: 1 }));
    await page.waitForTimeout(800);
    await expect(page.locator("#results")).toHaveClass(/hidden/);
    await page.goto(resultsUrl("ABV", "LOS", isoInDays(3), { a: 1, i: 2 }));
    await page.waitForTimeout(800);
    await expect(page.locator("#results")).toHaveClass(/hidden/);
  });

  test("the search API rejects bad input", async ({ request }) => {
    // Node can't resolve skyline.localhost; the search API answers on any host.
    const post = (legs: unknown) => request.post(`${mainHost()}/api/skyline/search`, { data: { legs } });
    expect((await post([{ leg: "out", origin: "ABV", destination: "ABV", date: isoInDays(3) }])).status()).toBe(400);
    expect((await post([{ leg: "out", origin: "ABV", destination: "LOS", date: isoInDays(-5) }])).status()).toBe(400);
    expect((await post([{ leg: "out", origin: "XXX", destination: "LOS", date: isoInDays(3) }])).status()).toBe(400);
    expect((await post([])).status()).toBe(400);
  });
});

test("form and typed search give the same results link", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder(/Lagos to Abuja next Friday/).fill("Abuja to Lagos tomorrow");
  await page.getByRole("button", { name: "Fill in" }).click();
  await expect(page).toHaveURL(/from=/);
  const typed = page.url();

  await page.goto("/");
  await page.getByRole("button", { name: /^Destination airport/ }).click();
  await page.getByLabel("Search airports").fill("LOS");
  await page.keyboard.press("Enter");
  await page.getByLabel("Departure date").fill(isoInDays(1));
  await page.getByRole("button", { name: "Search flights" }).click();
  await expect(page).toHaveURL(/from=/);
  expect(page.url()).toBe(typed);
});

test("an airline failing mid-search leaves the other results working", async ({ page }) => {
  // Turn the first airline that answers into a failure, as if it had timed out.
  await page.route("**/api/skyline/search", async (route) => {
    const res = await route.fetch({ url: route.request().url().replace("//skyline.localhost", "//localhost") });
    let failed = false;
    const body = (await res.text()).split("\n").map((line) => {
      if (!line) return line;
      const e = JSON.parse(line);
      if (!failed && e.type === "airline" && e.offers.length) {
        failed = true;
        return JSON.stringify({ type: "airline-error", leg: e.leg, airlineKey: e.airlineKey, message: "timed out after 38s" });
      }
      return line;
    }).join("\n");
    await route.fulfill({ response: res, body });
  });
  await page.goto(resultsUrl("LOS", "ABV", isoInDays(6), { a: 1 }));
  await waitForLeg(page);
  await expect(page.locator(".fail")).toContainText("Couldn't reach");
  await expect(page.locator(".fail")).toContainText("Other results are unaffected");
  expect(await page.locator("button.fcard").count()).toBeGreaterThan(0);
  await page.locator("button.fcard").first().click();
  await expect(page.getByRole("button", { name: "Get quotation" })).toBeVisible();
});

test.describe("layout widths", () => {
  for (const width of [360, 390, 768, 1024, 1440]) {
    test(`${width}px: no sideways scrolling on the landing page or results`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      expect(await horizontalOverflow(page)).toEqual([]);
      await page.goto(resultsUrl("LOS", "ABV", isoInDays(8), { a: 2, c: 1 }, isoInDays(11)));
      await waitForLeg(page);
      // The chosen date is fully visible in the date strip, with dates on both sides.
      const strip = await page.locator(".datestrip").boundingBox();
      const on = await page.locator(".datestrip button.on").boundingBox();
      expect(on!.x).toBeGreaterThanOrEqual(strip!.x + 40);
      expect(on!.x + on!.width).toBeLessThanOrEqual(strip!.x + strip!.width - 40);
      await page.locator("button.fcard").first().click();
      expect(await horizontalOverflow(page)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`results-${width}.png`), fullPage: false });
    });
  }
});

test("keyboard: the whole search can be done without a mouse, with visible focus", async ({ page }) => {
  await page.goto("/");
  const dest = page.getByRole("button", { name: /^Destination airport/ });
  await page.getByRole("button", { name: "Swap airports" }).focus();
  await page.keyboard.press("Shift+Tab"); // back onto Departure, then forward twice → Destination (keyboard focus, so :focus-visible applies)
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dest).toBeFocused();
  const outline = await dest.evaluate((e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`; });
  expect(outline).not.toBe("none 0px none");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Kano");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Destination airport: Kano" })).toBeVisible();
  await page.getByLabel("Departure date").fill(isoInDays(4)); // native date field; typing order depends on the OS locale
  await page.getByRole("button", { name: "Search flights" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/from=ABV&to=KAN/);
  await waitForLeg(page);
  await page.locator("button.fcard").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("button.fcard").first()).toHaveAttribute("aria-pressed", "true");
});

test.describe("subdomain routing", () => {
  test("the Skyline host serves Skyline at / and keeps the dashboard API out", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Skyline/);
    const api = await page.goto("/api/balances");
    expect(api!.status()).toBe(404);
  });
  test("the main TDIS host still serves Skyline under /skyline", async ({ page }) => {
    await page.goto(`${mainHost()}/skyline`);
    await expect(page).toHaveTitle(/Skyline/);
    await expect(page.getByRole("button", { name: "Search flights" })).toBeVisible();
  });
});
