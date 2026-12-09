import { expect, test, type Page } from "@playwright/test";
import { cardFare, isoInDays, waitForLeg } from "./helpers";

// Round-trip and multi-city journeys, and searching only the airlines the
// customer chose (docs/flights: airline filtering and journeys).

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "15 January" for a date n days from today. */
function spoken(n: number): string {
  const [, m, d] = isoInDays(n).split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]}`;
}

async function typeSearch(page: Page, text: string) {
  await page.getByPlaceholder(/Lagos to Abuja next Friday/).fill(text);
  await page.getByRole("button", { name: "Fill in" }).click();
}

/** Picks the first flight on the visible leg; returns its per-adult fare. */
async function pickFirst(page: Page): Promise<number> {
  await waitForLeg(page);
  const { fare } = await cardFare(page, 0);
  await page.locator("button.fcard").first().click();
  return fare;
}

test("typed multi-city journey → one flight per leg → one combined quotation", async ({ page }) => {
  await page.goto("/flight");
  await typeSearch(page, `I want to travel from Abuja to Lagos on ${spoken(12)} and continue to Jos on ${spoken(20)}`);
  await expect(page).toHaveURL(new RegExp(`from=ABV&to=LOS&d=${isoInDays(12)}&n=JOS%3A${isoInDays(20)}`));
  await expect(page.getByRole("radio", { name: "Multi-city" })).toHaveAttribute("aria-checked", "true");

  const tabs = page.getByRole("tablist", { name: "Flights in this journey" }).getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toContainText("ABV → LOS");
  await expect(tabs.nth(1)).toContainText("LOS → JOS");

  const f1 = await pickFirst(page);
  // Choosing flight 1 moves on to flight 2.
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".sumbar")).toContainText("1 of 2 flights chosen");
  const f2 = await pickFirst(page);

  const total = `₦${(f1 + f2).toLocaleString("en-US")}`;
  await expect(page.locator(".journey .jl.tot")).toContainText(total);
  await expect(page.locator(".sumbar .tot")).toHaveText(total);
  await page.getByRole("button", { name: "Get quotation" }).click();
  const sheet = page.getByRole("dialog", { name: "Your quotation" });
  await expect(sheet.locator(".breakdown .l.t")).toContainText(total);
  await expect(sheet.locator(".breakdown")).toContainText("Flight 1");
  await expect(sheet.locator(".breakdown")).toContainText("Flight 2");
  const dl = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^TDIS-Quote-.*\.png$/);
});

test("Abuja Lagos Abuja is a round trip, searched together", async ({ page }) => {
  await page.goto("/flight");
  await typeSearch(page, `Abuja Lagos Abuja, ${spoken(15)} to ${spoken(40)}`);
  await expect(page).toHaveURL(new RegExp(`from=ABV&to=LOS&d=${isoInDays(15)}&r=${isoInDays(40)}`));
  const tabs = page.getByRole("tablist", { name: "Flights in this journey" }).getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toContainText("LOS → ABV");
});

test("multi-city from the form: add a flight, then search", async ({ page }) => {
  await page.goto("/flight");
  await page.getByRole("radio", { name: "Multi-city" }).click();
  await page.getByRole("button", { name: /^Departure airport/ }).click();
  await page.getByRole("dialog", { name: "Choose an airport" }).getByLabel("Search airports").fill("Lagos");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Destination airport/ }).click();
  await page.getByRole("dialog", { name: "Choose an airport" }).getByLabel("Search airports").fill("Abuja");
  await page.keyboard.press("Enter");
  await page.getByLabel("Flight 1 date").fill(isoInDays(9));
  await page.getByRole("button", { name: /^Flight 2 destination/ }).click();
  await page.getByRole("dialog", { name: "Choose an airport" }).getByLabel("Search airports").fill("Kano");
  await page.keyboard.press("Enter");
  await page.getByLabel("Flight 2 date").fill(isoInDays(11));
  await page.getByRole("button", { name: "+ Add another flight" }).click();
  await page.getByRole("button", { name: /^Flight 3 destination/ }).click();
  await page.getByRole("dialog", { name: "Choose an airport" }).getByLabel("Search airports").fill("Lagos");
  await page.keyboard.press("Enter");
  await page.getByLabel("Flight 3 date").fill(isoInDays(14));
  await page.getByRole("button", { name: "Search flights" }).click();
  await expect(page).toHaveURL(/from=LOS&to=ABV.*n=KAN%3A.*%2CLOS%3A/);
  await expect(page.getByRole("tablist", { name: "Flights in this journey" }).getByRole("tab")).toHaveCount(3);
});

test("chosen airlines: only their fares are shown, and a missing one is named", async ({ page }) => {
  await page.goto(`/flight?from=ABV&to=LOS&d=${isoInDays(8)}&a=1&al=AIRPEACE%2CUNITED`);
  await waitForLeg(page);
  await expect(page.locator(".picked")).toContainText("Air Peace");
  await expect(page.locator(".picked")).toContainText("United Nigeria");
  const names = await page.locator("button.fcard .name").allTextContents();
  for (const n of names) expect(["Air Peace", "United Nigeria"]).toContain(n);
  for (const airline of ["Air Peace", "United Nigeria"]) {
    if (!names.includes(airline)) await expect(page.locator(".al-status")).toContainText(new RegExp(`(No|reach) ${airline}`));
  }
  // Back to every airline in one tap.
  await page.getByRole("button", { name: "Search all airlines" }).first().click();
  await expect(page).not.toHaveURL(/al=/);
});

test("international route with a chosen airline never shows another airline", async ({ page }) => {
  await page.goto(`/flight?from=LOS&to=LON&d=${isoInDays(25)}&a=1&al=EMIRATES`);
  await waitForLeg(page);
  const names = await page.locator("button.fcard .name").allTextContents();
  for (const n of names) expect(n).toBe("Emirates");
  if (names.length === 0) await expect(page.locator(".al-status")).toContainText("No Emirates flights available");
});

test("airline picker filters the search", async ({ page }) => {
  await page.goto("/flight");
  await typeSearch(page, "Air Peace from Lagos to Abuja tomorrow");
  await expect(page.locator(".nl-out")).toContainText("Only Air Peace");
  await expect(page).toHaveURL(/al=AIRPEACE/);
  await expect(page.locator(".al-btn")).toContainText("Air Peace");
  await waitForLeg(page);
  for (const n of await page.locator("button.fcard .name").allTextContents()) expect(n).toBe("Air Peace");
});
