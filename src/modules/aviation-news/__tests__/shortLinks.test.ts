import { describe, expect, it } from "@jest/globals";
import { clearOldLinks, openLink, shortLink, SHORT_BASE, type LinkStore } from "../shortLinks";

const LONG = `https://news.google.com/rss/articles/${"CBMi".repeat(60)}?oc=5`;
function memory() {
  const rows = new Map<string, { url: string; createdAt: Date }>();
  const store: LinkStore = {
    get: async (c) => rows.get(c) ?? null,
    add: async (c, url) => void rows.set(c, { url, createdAt: new Date() }),
    clear: async (before) => rows.forEach((r, c) => void (r.createdAt < before && rows.delete(c))),
  };
  return { rows, store };
}

describe("short news links", () => {
  it("is short, opens the story, and is the same each time", async () => {
    const { rows, store } = memory();
    const link = await shortLink(LONG, store);
    expect(link).toMatch(/^https:\/\/www\.tdislogistics\.agency\/n\/[2-9a-z]{6}$/);
    expect(await shortLink(LONG, store)).toBe(link);
    expect(rows.size).toBe(1);
    const code = link.slice(SHORT_BASE.length);
    expect(await openLink(code, store)).toBe(LONG);
    expect(await openLink(code.toUpperCase(), store)).toBe(LONG);
  });
  it("another story with the same code gets a longer one", async () => {
    const { rows, store } = memory();
    const code = (await shortLink(LONG, store)).slice(SHORT_BASE.length);
    rows.set(code, { url: "https://other.example/story", createdAt: new Date() });
    const next = (await shortLink(LONG, store)).slice(SHORT_BASE.length);
    expect(next).toHaveLength(8);
    expect(await openLink(next, store)).toBe(LONG);
  });
  it("sends the full link when saving fails", async () => {
    const { store } = memory();
    expect(await shortLink(LONG, { ...store, add: async () => Promise.reject(new Error("down")) })).toBe(LONG);
  });
  it("leaves short and non-web addresses alone", async () => {
    const { rows, store } = memory();
    for (const u of ["https://a.example/x", "javascript:alert(1)"]) expect(await shortLink(u, store)).toBe(u);
    expect(rows.size).toBe(0);
  });
  it("unknown, odd and 90-day-old codes open nothing", async () => {
    const { rows, store } = memory();
    rows.set("abcdef", { url: LONG, createdAt: new Date(Date.now() - 91 * 86_400_000) });
    rows.set("bcdefg", { url: "javascript:alert(1)", createdAt: new Date() });
    for (const c of ["abcdef", "bcdefg", "zzzzzz", "../../x", ""]) expect(await openLink(c, store)).toBeNull();
    await clearOldLinks(store);
    expect(rows.has("abcdef")).toBe(false);
  });
});
