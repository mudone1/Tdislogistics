import { describe, expect, it, jest } from "@jest/globals";
import { answerOneQuote, askHelper, overlandSearcher, QuoteStopped, toOptions, type QuoteStore } from "../overlandQuote";
import type { SeenFlight } from "../overlandRules";

const q = { origin: "ABV", destination: "LOS", date: "2026-12-28" };
const flights: SeenFlight[] = [
  { departureTime: "11:35", number: "OF1199", fares: [{ name: "Economy Flex", price: 230000, id: "2" }, { name: "Economy Saver", price: 201000, id: "1" }, { name: "Premium Economy", price: 300000, id: "3" }] },
  { departureTime: "17:00", number: "OF1201", fares: [] },
];
function store() {
  const rows = new Map<string, string>();
  const s: QuoteStore = {
    get: async (k) => rows.get(k) ?? null,
    set: async (k, v) => void rows.set(k, v),
    swap: async (k, from, to) => rows.get(k) === from && !!rows.set(k, to),
    remove: async (k) => void rows.delete(k),
    list: async (p) => [...rows].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
  };
  return { rows, s };
}
const on = async () => 5_000;
const helper = async (s: QuoteStore, read: Parameters<typeof answerOneQuote>[0]) => { while (!(await answerOneQuote(read, s))) await new Promise((r) => setTimeout(r, 2)); };

describe("Overland fares for a quote", () => {
  it("the helper reads, the quote gets the flights, and nothing is left behind", async () => {
    const { rows, s } = store();
    const [got] = await Promise.all([askHelper(q, s, on, 2), helper(s, async (asked) => { expect(asked).toEqual(q); return flights; })]);
    expect(got).toEqual(flights);
    expect(rows.size).toBe(0);
  });
  it("a security check ends the quote and rests the next ones without asking the helper", async () => {
    const { rows, s } = store();
    const ask = askHelper(q, s, on, 2).catch((e: Error) => e.message);
    await helper(s, async () => { throw new QuoteStopped("Overland showed its security check (hcaptcha)"); });
    expect(await ask).toMatch(/security check/);
    await expect(askHelper(q, s, on, 2)).rejects.toThrow("resting");
    expect([...rows.keys()]).toEqual(["quotes-rest-until"]);
    expect(await answerOneQuote(async () => flights, s)).toBe(false);
  });
  it("computer off, or on a booking: said at once or soon, and an unanswered quote is withdrawn", async () => {
    const { rows, s } = store();
    await expect(askHelper(q, s, async () => Infinity)).rejects.toThrow("off");
    await expect(askHelper(q, s, on, 2, 10)).rejects.toThrow("busy with a booking");
    expect(rows.size).toBe(0);
  });
  it("cheapest open fare of each cabin; a full flight has none", () => {
    const [a, b] = toOptions(flights, q.date);
    expect(a).toMatchObject({ airline: "Overland Airways", flightNumber: "OF1199", fare: 201000, date: q.date });
    expect(a!.fareClasses.map((c) => [c.name, c.fare])).toEqual([["Economy", 201000], ["Premium Economy", 300000]]);
    expect(b).toMatchObject({ fare: null, fareClasses: [] });
  });
  it("only a quote that needs fares goes to the helper, and only on Overland's airports", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const route = jest.fn(async (query: object) => ({ query, options: [], searchedAt: "" }) as never);
    const ask = jest.fn(async () => flights);
    const search = overlandSearcher(route, ask);
    await search(q);
    expect(ask).not.toHaveBeenCalled();
    expect((await search({ ...q, purpose: "portal" })).options).toHaveLength(2);
    await expect(search({ ...q, destination: "KAN", purpose: "portal" })).rejects.toThrow("doesn't fly");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
