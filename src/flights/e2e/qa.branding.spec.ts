import { expect, test, type Page } from "@playwright/test";
import { isoInDays, waitForLeg } from "./helpers";

// Company branding saved in the browser (docs: "Save Custom Company Branding"):
// set it up once, come back later and it is there; update, reset, clear;
// unreadable storage is handled. Runs on desktop and on a phone.

const KEY = "tdis-flights-brand-profile-v2";
const LOGO_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="160"><rect width="480" height="160" fill="none"/><circle cx="80" cy="80" r="62" fill="#0f766e"/><text x="160" y="100" font-family="Arial" font-weight="800" font-size="64" fill="#0f766e">ACME</text></svg>`,
);

async function openOptions(page: Page) {
  await page.goto(`/flight?from=LOS&to=ABV&d=${isoInDays(9)}&a=1`);
  await waitForLeg(page);
  await page.getByRole("button", { name: /Download all options/ }).click();
  const sheet = page.getByRole("dialog", { name: "All flight options" });
  await expect(sheet.getByRole("button", { name: /Download PNG/ })).toBeEnabled();
  return sheet;
}

const storedProfile = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

test("company branding is saved in the browser and comes back on the next visit", async ({ page, browser }, info) => {
  // 1–5: set it up once.
  let sheet = await openOptions(page);
  await expect(sheet.getByRole("radio", { name: /TDIS Logistics/ })).toHaveAttribute("aria-checked", "true");
  await sheet.getByRole("radio", { name: /My company/ }).click();
  await sheet.getByLabel("Company name").fill("Acme Travel");
  await sheet.getByLabel("Upload company logo").setInputFiles({ name: "acme.svg", mimeType: "image/svg+xml", buffer: LOGO_SVG });
  await expect(sheet.locator(".logo-thumb img")).toBeVisible();
  await sheet.locator("#bPhone").fill("+234 801 234 5678");
  await sheet.getByLabel("Email").fill("hi@acme.test");
  await sheet.getByLabel("Header colour (hex)").fill("#0F766E");
  await expect(sheet.getByText("✓ Saved in this browser")).toBeVisible();
  const saved = JSON.parse((await storedProfile(page))!);
  expect(saved.version).toBe(2);
  expect(saved.brand).toMatchObject({ company: "Acme Travel", phone: "+234 801 234 5678", email: "hi@acme.test" });
  expect(saved.brand.colors.primary).toBe("#0f766e");
  expect(saved.brand.logo).toMatch(/^data:image\/(png|webp);base64,/);

  // 6: download with it.
  let dl = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^Acme-Travel-Flight-Options-/);

  // Reset to TDIS switches the image back but keeps the saved branding.
  await sheet.getByRole("button", { name: "Reset to TDIS branding" }).click();
  await expect(sheet.getByRole("radio", { name: /TDIS Logistics/ })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByText(/Your saved branding for Acme Travel is kept/)).toBeVisible();
  expect(await storedProfile(page)).not.toBeNull();
  dl = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^TDIS-Flight-Options-/);

  // 7–9: another day = a brand-new browser session with the same site data.
  const state = await page.context().storageState();
  const later = await browser.newContext({ ...info.project.use, storageState: state, baseURL: info.project.use.baseURL });
  const p2 = await later.newPage();
  sheet = await openOptions(p2);
  await expect(sheet.getByRole("radio", { name: /TDIS Logistics/ })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("radio", { name: /Use saved: Acme Travel/ })).toBeVisible();
  await sheet.getByRole("radio", { name: /My company/ }).click();
  // Nothing to upload or type: the saved card, logo and colours are there.
  await expect(sheet.locator(".saved-card")).toContainText("Acme Travel");
  await expect(sheet.locator(".saved-card .logo-thumb img")).toBeVisible();
  await expect(sheet.getByLabel("Company name")).toHaveCount(0);
  await expect(sheet.locator(".sc-swatches span").first()).toHaveAttribute("style", /15,\s*118,\s*110|#0f766e/i);
  await expect(sheet.getByRole("button", { name: /Download PNG/ })).toBeEnabled();
  dl = p2.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^Acme-Travel-Flight-Options-/);

  // Update: edits replace the one saved profile.
  await sheet.getByRole("button", { name: "Update branding" }).click();
  await expect(sheet.getByLabel("Company name")).toHaveValue("Acme Travel");
  await expect(sheet.locator("label.up-btn")).toContainText("Replace logo");
  await sheet.getByLabel("Company name").fill("Acme Holidays");
  await sheet.getByRole("button", { name: "Save branding" }).click();
  await expect(sheet.locator(".saved-card")).toContainText("Acme Holidays");
  const keys = await p2.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("tdis-flights-")));
  expect(keys.filter((k) => k.includes("brand"))).toEqual([KEY]);
  expect(JSON.parse((await storedProfile(p2))!).brand.company).toBe("Acme Holidays");

  // Clear saved branding: asks first, then removes it from the browser.
  await sheet.getByRole("button", { name: "Clear saved branding" }).click();
  await sheet.getByRole("button", { name: "Keep it" }).click();
  expect(await storedProfile(p2)).not.toBeNull();
  await sheet.getByRole("button", { name: "Clear saved branding" }).click();
  await sheet.getByRole("button", { name: "Yes, clear saved branding" }).click();
  await expect(sheet.getByText("Your saved company branding was removed from this browser.")).toBeVisible();
  await expect(sheet.getByRole("radio", { name: /TDIS Logistics/ })).toHaveAttribute("aria-checked", "true");
  expect(await storedProfile(p2)).toBeNull();
  await sheet.getByRole("radio", { name: /My company/ }).click();
  await expect(sheet.getByLabel("Company name")).toHaveValue("");
  await later.close();
});

test("unreadable saved branding is removed with a message, and TDIS still works", async ({ page }) => {
  await page.addInitScript((k) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem(k, "{not json"); sessionStorage.setItem("seeded", "1"); } }, KEY);
  const sheet = await openOptions(page);
  await expect(sheet.getByText(/couldn't be read, so it was removed/)).toBeVisible();
  expect(await storedProfile(page)).toBeNull();
  const dl = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download PNG/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^TDIS-Flight-Options-/);
});
