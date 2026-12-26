import type { Page } from "playwright";
import type { TableOnPage } from "../../booking-desk/rebookByHand";

/** Every table on the page as text; a box in a cell gives what is typed in it. Reads only. */
export async function tablesOnPage(page: Page): Promise<TableOnPage[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("table"))
      .filter((t) => !t.querySelector("table"))
      .map((t) => {
        const rows = Array.from(t.querySelectorAll("tr")).map((tr) =>
          Array.from(tr.querySelectorAll("th, td")).map((c) => {
            const box = c.querySelector<HTMLInputElement>("input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=submit]):not([type=button])");
            return (box ? box.value : (c.textContent ?? "")).replace(/\s+/g, " ").trim();
          })
        );
        const head = rows.findIndex((r) => r.filter(Boolean).length > 1);
        return { headers: head < 0 ? [] : rows[head]!, rows: head < 0 ? [] : rows.slice(head + 1) };
      })
  );
}
