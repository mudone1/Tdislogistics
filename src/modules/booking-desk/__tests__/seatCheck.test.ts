/** @jest-environment node */
import { describe, it, expect, jest } from "@jest/globals";
import { callSearch } from "@/modules/travel-assistant/search/quoteSearch";
import * as reader from "@/modules/booking-desk/bookingRequest";
import { POST } from "@/app/api/assistant/booking-desk/request/route";

jest.mock("@/modules/travel-assistant/search/quoteSearch", () => ({ callSearch: jest.fn(), saysNoFlight: (e: string) => /doesn'?t fly|no flight scheduled/i.test(e), AIRLINE_TIMEOUT_MS: {} }));
jest.mock("@/modules/booking-desk/internalAuth", () => ({ bookingDeskAuthorized: () => true, unauthorized: () => Response.json({}, { status: 401 }) }));

const request = {
  airline: "UNITED", airlineText: null, origin: "ABV", destination: "LOS", date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), time: "07:00", returnDate: null, returnTime: null, cabin: "ECONOMY",
  passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }], phone: "08031234567", email: "john@example.com",
};
const option = (economy: number | null) => ({
  departureTime: "07:10", seatStatus: null,
  fareClasses: [{ name: "Economy", fare: economy, soldOut: economy == null }, { name: "Business", fare: 400000, soldOut: false }],
});
const search = callSearch as unknown as jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const check = async (body: unknown) => (await POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }))).json();

// Monitor & book (TDIS, 2026-12-19): the bot sends a request it has read before, to be searched again.
describe("seat check for MB", () => {
  it("searches again without reading any text", async () => {
    const read = jest.spyOn(reader, "readBookingRequest");
    search.mockResolvedValueOnce({ options: [option(null)] }).mockResolvedValueOnce({ options: [option(150000)] });
    const full = await check({ request });
    expect(full).toMatchObject({ status: "ready", flight: { departureTime: "07:10", price: null, offer: { cabin: "BUSINESS" } } });
    const open = await check({ request });
    expect(open).toMatchObject({ status: "ready", flight: { departureTime: "07:10", price: "₦150,000" } });
    expect(read).not.toHaveBeenCalled();
    expect(open.request.passengers).toEqual(request.passengers);
  });
  it("a failed search gives its reason, not a crash (Enugu Air ENU-ENU, 2026-12-19)", async () => {
    search.mockResolvedValueOnce({ error: "Enugu Air doesn't fly ENU to ENU", stage: "SEARCH" });
    expect(await check({ request: { ...request, origin: "ENU", destination: "ENU" } })).toMatchObject({ status: "error", message: expect.stringContaining("doesn't fly ENU to ENU") });
  });
  it("the airline doesn't fly the route: no flight, not a failed search (TDIS, 2026-12-30)", async () => {
    search.mockResolvedValueOnce({ error: "XeJet doesn't fly ABV to KAN (destinations offered from ABV: LOS)" });
    expect(await check({ request })).toMatchObject({ status: "none" });
    // Its airport list didn't load: that says nothing about the route.
    search.mockResolvedValueOnce({ error: "XeJet doesn't fly from ABV (origins offered: none)" });
    expect(await check({ request })).toMatchObject({ status: "error" });
    // One of the agent portals: FlyBro's word alone isn't enough.
    search.mockResolvedValueOnce({ error: "Ibom Air doesn't fly UYO to ABV (no flight scheduled on FlyBro)" });
    expect(await check({ request: { ...request, airline: "IBOM", origin: "UYO", destination: "ABV" } })).toMatchObject({ status: "error" });
    search.mockResolvedValueOnce({ options: [] });
    expect(await check({ request: { ...request, airline: "IBOM", origin: "UYO", destination: "ABV" } })).toMatchObject({ status: "none" });
  });
  it("nothing sent: refused", async () => {
    expect(await check({})).toMatchObject({ error: "text is required" });
  });
});
