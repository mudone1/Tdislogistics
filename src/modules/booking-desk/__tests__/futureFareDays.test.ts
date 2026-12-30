/** @jest-environment node */
import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { callSearch } from "@/modules/travel-assistant/search/quoteSearch";
import * as reader from "@/modules/booking-desk/bookingRequest";
import { FUTURE_FARE_BUDGET_MS, FUTURE_FARE_DAYS, firstFutureDay } from "@/modules/booking-desk/futureFareDays";
import { POST } from "@/app/api/assistant/booking-desk/request/route";

jest.mock("@/modules/travel-assistant/search/quoteSearch", () => ({ callSearch: jest.fn(), saysNoFlight: (e: string) => /doesn'?t fly|no flight scheduled/i.test(e), AIRLINE_TIMEOUT_MS: {} }));
jest.mock("@/modules/booking-desk/internalAuth", () => ({ bookingDeskAuthorized: () => true, unauthorized: () => Response.json({}, { status: 401 }) }));

const day10 = reader.addDays(new Date().toISOString().slice(0, 10), 10);
const plus = (n: number) => reader.addDays(day10, n);
const john = { title: "Mr", firstName: "John", lastName: "Okafor" };
const request = {
  airline: "AIRPEACE", airlineText: null, origin: "ABV", destination: "YOL", date: day10, time: null, returnDate: null, returnTime: null, cabin: "ECONOMY",
  passengers: [john], phone: "08031234567", email: "john@example.com", futureFare: true,
};
/** A portal flight: class Y with these seats (null: no Y on it), and a cheaper class open. */
const flight = (time: string, y: number | null) => ({
  departureTime: time, seatStatus: null,
  fareClasses: [
    { name: "Economy", fare: 120000, soldOut: false, seatsLeft: 5 },
    ...(y === null ? [] : [{ name: "Economy Y", fare: y ? 250000 : null, soldOut: !y, seatsLeft: y }]),
  ],
});
const search = callSearch as unknown as jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const days = (table: Record<string, unknown[]>) => search.mockImplementation(async (...a) => ({ options: table[a[3] as string] ?? [] }));
const ask = async (over: object = {}, body: object = {}) => {
  jest.spyOn(reader, "readBookingRequest").mockResolvedValue({ ...request, ...over } as never);
  return (await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ text: "Mr John Okafor", ...body }) }))).json();
};

describe("Future Fare: the first day from the 10th with seats (TDIS, 2026-12-27)", () => {
  beforeEach(() => { search.mockReset(); });

  it("the 10th day has seats: that day, one search, its own cabin on the portal only", async () => {
    days({ [day10]: [flight("07:10", 9)] });
    expect(await ask()).toMatchObject({ status: "ready", request: { date: day10 }, flight: { departureTime: "07:10", price: "₦250,000" } });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]![5]).toEqual(["Economy"]);
    expect(search.mock.calls[0]![7]).toBe("watch");
  });

  it("no flight, class Y full, or no Y at all: the next day; another class is never taken", async () => {
    days({ [plus(1)]: [flight("07:10", 0)], [plus(2)]: [flight("07:10", null)], [plus(3)]: [flight("07:10", 0), flight("15:00", 4)] });
    expect(await ask()).toMatchObject({ status: "ready", request: { date: plus(3), futureFare: true }, flight: { departureTime: "15:00" } });
    expect(search).toHaveBeenCalledTimes(4);
  });

  it("seats for everyone, infants on a lap", async () => {
    days({ [day10]: [flight("07:10", 1)], [plus(1)]: [flight("07:10", 2)] });
    const two = [john, { ...john, firstName: "Ada" }];
    expect((await ask({ passengers: two })).request.date).toBe(plus(1));
    expect((await ask({ passengers: [john, { ...john, firstName: "Ben", type: "INFANT", dateOfBirth: reader.addDays(day10, -100) }] })).request.date).toBe(day10);
  });

  it("several flights that day: picked from, on that day's date", async () => {
    days({ [plus(1)]: [flight("07:10", 9), flight("15:00", 9)] });
    const r = await ask();
    expect(r).toMatchObject({ status: "choose", request: { date: plus(1) } });
    expect(r.flights).toHaveLength(2);
  });

  it("a flight gone while saving is skipped on its own day only", async () => {
    days({ [day10]: [flight("07:10", 9)], [plus(1)]: [flight("07:10", 9)] });
    expect((await ask({}, { soldOutTimes: [`${day10} 07:10`] })).request.date).toBe(plus(1));
  });

  it("none on any day: says how far it looked; a failed search is not 'no seats'", async () => {
    days({});
    expect(await ask()).toMatchObject({ status: "none", request: { date: day10 }, lastDate: plus(FUTURE_FARE_DAYS - 1) });
    search.mockReset();
    search.mockResolvedValueOnce({ options: [] }).mockResolvedValue({ options: [], error: "timed out" });
    expect(await ask()).toMatchObject({ status: "error", message: expect.stringContaining(plus(1)) });
  });

  it("an ordinary date is never moved", async () => {
    days({ [plus(1)]: [flight("07:10", 9)] });
    expect(await ask({ futureFare: undefined })).toMatchObject({ status: "none" });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("stops while there is still time to answer", async () => {
    let t = 0;
    const r = await firstFutureDay(day10, 1, async () => { t += 30_000; return { flights: [] }; }, () => t);
    expect(r).toEqual({ kind: "none", from: day10, to: plus(3) });
    expect(t).toBeLessThanOrEqual(FUTURE_FARE_BUDGET_MS);
  });
});
