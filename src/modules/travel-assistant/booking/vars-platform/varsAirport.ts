import type { Page } from "playwright";
import { airlineCodes } from "../../core/airportCodes";

/**
 * The code this airport has in one of the portal's lists (#Origin,
 * #Destination...), waiting for the list to be filled; null when it isn't
 * there. United has Anambra as CHE, not ANA (TDIS, 2026-12-24).
 */
export async function airportInList(page: Page, list: string, code: string, timeout = 8000): Promise<string | null> {
  const option = page.locator(airlineCodes(code).map((c) => `${list} option[value="${c}"]`).join(", ")).first();
  // "attached", not "visible": an <option> never counts as visible.
  const found = await option.waitFor({ state: "attached", timeout }).then(() => true, () => false);
  return found ? option.getAttribute("value") : null;
}
