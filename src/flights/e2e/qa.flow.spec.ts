import { expect, test, type Page } from "@playwright/test";
import { cardFare, expectedTotal, isoInDays, naira, pngSize, waitForLeg } from "./helpers";

// The main customer journeys from docs/flights/01 §9. Runs on desktop and on a phone.

async function pickAirport(page: Page, which: "Departure" | "Destination", text: string) {
  await page.getByRole("button", { name: new RegExp(`^${which} airport`) }).click();
  await page.getByRole("dialog", { name: "Choose an airport" }).getByLabel("Search airports").fill(text);
  await page.keyboard.press("Enter");
}

test("form search → select → quotation PNG and all-options PNG", async ({ page }, info) => {
  await page.goto("/flight");
  await pickAirport(page, "Departure", "Lagos");
  await pickAirport(page, "Destination", "Port Harcourt");
  await expect(page.getByRole("button", { name: "Departure airport: Lagos" })).toBeVisible();
  await page.getByLabel("Departure date").fill(isoInDays(10));
  await page.locator(".pax-btn").click();
  const pax = page.getByRole("dialog", { name: "Passengers" });
  await pax.getByRole("button", { name: "More Adults" }).click();
  await pax.getByRole("button", { name: "More Children" }).click();
  await pax.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Search flights" }).click();

  await expect(page).toHaveURL(/from=LOS&to=PHC.*a=2&c=1/);
  await waitForLeg(page);
  const fare = await cardFare(page, 0);
  await page.locator("button.fcard").first().click();
  const want = expectedTotal([fare], { a: 2, c: 1 });
  await expect(page.locator(".sumbar .tot")).toHaveText(`₦${want.toLocaleString("en-US")}`);

  await page.getByRole("button", { name: "Get quotation" }).click();
  const sheet = page.getByRole("dialog", { name: "Your quotation" });
  await expect(sheet.locator(".breakdown .l.t")).toContainText(`₦${want.toLocaleString("en-US")}`);
  await sheet.getByPlaceholder("Full name").fill("Test Passenger");
  const dl = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  const quote = await dl;
  expect(quote.suggestedFilename()).toMatch(/^TDIS-Quote-\d{6}-[A-Z0-9]{4}\.png$/);
  expect(await pngSize(quote, info.outputPath("quote.png"))).toEqual({ width: 2160, height: 2700 });
  await sheet.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: /Download all options/ }).click();
  const cmp = page.getByRole("dialog", { name: "All flight options" });
  const dl2 = page.waitForEvent("download");
  await cmp.getByRole("button", { name: /Download PNG/ }).click();
  const all = await dl2;
  expect(all.suggestedFilename()).toMatch(/^TDIS-Flight-Options-LOS-PHC-\d{4}-\d{2}-\d{2}\.png$/);
  // The options image is as tall as its list: 1080 px wide (2× density), between the minimum and one 9:16 page.
  const opt = await pngSize(all, info.outputPath("options.png"));
  expect(opt.width).toBe(2160);
  expect(opt.height).toBeGreaterThanOrEqual(1520);
  expect(opt.height).toBeLessThanOrEqual(3840);

  // My company branding: own name in the file, live preview, one-click reset back to TDIS.
  await cmp.getByRole("radio", { name: /My company/ }).click();
  await cmp.getByLabel("Company name").fill("Acme Travel");
  await cmp.getByLabel("Header colour (hex)").fill("#0F766E");
  await cmp.getByLabel("Email").fill("hi@acme.test");
  await expect(cmp.getByRole("button", { name: /Download PNG/ })).toBeEnabled();
  const dl3 = page.waitForEvent("download");
  await cmp.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl3).suggestedFilename()).toMatch(/^Acme-Travel-Flight-Options-LOS-PHC-/);
  await cmp.getByRole("button", { name: "Reset to TDIS branding" }).click();
  await expect(cmp.getByRole("radio", { name: /TDIS Logistics/ })).toHaveAttribute("aria-checked", "true");
  await expect(cmp.getByLabel("Company name")).toHaveCount(0);
  const dl4 = page.waitForEvent("download");
  await cmp.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl4).suggestedFilename()).toMatch(/^TDIS-Flight-Options-LOS-PHC-/);
});

test("typed search asks for what's missing, then searches", async ({ page }) => {
  await page.goto("/flight");
  await page.getByPlaceholder(/Lagos to Abuja next Friday/).fill("to Owerri on Saturday");
  await page.getByRole("button", { name: "Fill in" }).click();
  // Abuja is pre-filled as the departure, so nothing is missing: it searches straight away.
  await expect(page.getByRole("button", { name: "Destination airport: Owerri" })).toBeVisible();
  await expect(page).toHaveURL(/from=ABV&to=QOW/);
  await waitForLeg(page);

  await page.goto("/flight");
  await page.getByRole("button", { name: "Swap airports" }).click(); // departure is now empty
  await page.getByPlaceholder(/Lagos to Abuja next Friday/).fill("to Kano tomorrow");
  await page.getByRole("button", { name: "Fill in" }).click();
  const ask = page.locator(".clarify");
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/from/i);
  expect(page.url()).not.toContain("from="); // no search until answered
  await ask.getByRole("button", { name: /Lagos/ }).first().click();
  await expect(page).toHaveURL(/from=LOS&to=KAN/);
});

test("round trip, 2 adults + 1 child + 1 infant: totals add up on screen and in the quotation", async ({ page }) => {
  await page.goto("/flight");
  await page.getByPlaceholder(/Lagos to Abuja next Friday/).fill(`Lagos to Abuja in 5 days and return in 9 days, 2 adults 1 child 1 infant`);
  await page.getByRole("button", { name: "Fill in" }).click();
  // "return in 9 days" counts from the outbound date (5 + 9 = 14 days from today).
  await expect(page).toHaveURL(new RegExp(`from=LOS&to=ABV&d=${isoInDays(5)}&r=${isoInDays(14)}&a=2&c=1&i=1`));
  await waitForLeg(page);
  const out = await cardFare(page, 0);
  await page.locator("button.fcard").first().click();
  await expect(page.getByRole("tab", { name: /Return/ })).toHaveAttribute("aria-selected", "true");
  await waitForLeg(page);
  const ret = await cardFare(page, 0);
  await page.locator("button.fcard").first().click();
  const want = expectedTotal([out, ret], { a: 2, c: 1, i: 1 });
  await expect(page.locator(".sumbar .tot")).toHaveText(`₦${want.toLocaleString("en-US")}`);

  await page.getByRole("button", { name: "Get quotation" }).click();
  const lines = page.locator(".breakdown .l:not(.t)");
  const amounts = (await lines.allInnerTexts()).filter((t) => /@/.test(t)).map((t) => naira(t.split(/\t|\n/).pop()!) || 0);
  expect(amounts).toHaveLength(6);
  expect(amounts.reduce((a, b) => a + b, 0)).toBe(want);
  await expect(page.locator(".breakdown .l.t")).toContainText(`₦${want.toLocaleString("en-US")}`);
});
