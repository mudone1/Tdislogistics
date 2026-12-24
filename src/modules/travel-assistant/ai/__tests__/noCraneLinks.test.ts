import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

// The WhatsApp quote as it is sent: no link for Air Peace, Aero, Arik or Ibom,
// and no word about where a price came from (TDIS, 2026-12-23).
jest.mock("web-push", () => ({ __esModule: true, default: { setVapidDetails: () => {}, sendNotification: async () => {} } }), { virtual: true });
jest.mock("@/modules/travel-assistant/storage/ChatMemoryRepository", () => ({
  ChatMemoryRepository: { getOrCreateSession: async () => ({ id: "s" }), updateSlots: async () => {}, appendMessage: async () => {}, getRecentMessages: async () => [] },
}));
jest.mock("@/modules/travel-assistant/storage/FlightSearchHistoryRepository", () => ({ FlightSearchHistoryRepository: { saveSearch: async () => ({ referenceId: "TDIS-1" }) } }));
jest.mock("@/modules/travel-assistant/storage/NotificationRepository", () => ({ NotificationRepository: { create: async () => {} } }));

process.env.CONNECTOR_SERVICE_URL = "http://connector.test";
process.env.CONNECTOR_SERVICE_API_KEY = "x";

type Asked = { airline: string; purpose?: string; origin: string; destination: string; date: string };
const flight = (airline: string, fare: number) => ({
  airline, flightNumber: "X-1", departureTime: "09:00", arrivalTime: "10:00", date: "2026-12-28", durationMinutes: 60, fare, currency: "NGN", seatStatus: null, raw: "",
  fareClasses: [{ name: "Economy", fare, currency: "NGN", soldOut: false, seatsLeft: 4, refundPolicy: null, baggage: null }],
});

async function quote(site: (a: Asked) => object, opts: { deadline?: boolean; message?: string; overlandFlies?: boolean } = {}) {
  jest.spyOn(global, "fetch").mockImplementation((async (_u: string, init: { body: string }) => {
    const a = JSON.parse(init.body) as Asked;
    const base = { query: a, options: [], searchedAt: "" };
    const body = a.purpose === "portal" ? site(a)
      : ["AIRPEACE", "AERO", "ARIK", "IBOM"].includes(a.airline) ? { error: "prices couldn't be read on FlyBro (status: failed)" }
      : a.airline === "OVERLAND" && opts.overlandFlies ? {}
      : { error: `${a.airline} doesn't fly ${a.origin} to ${a.destination}` };
    return new Response(JSON.stringify({ ...base, ...body }), { status: 200 });
  }) as never);
  const { handleReturnLeg } = await import("../ConversationOrchestrator");
  const r = await handleReturnLeg(
    { sessionKey: "k", displayName: null, isAuthenticated: false, searchOnly: true, ...(opts.deadline === false ? {} : { deadlineAt: Date.now() + 60_000 }) },
    { origin: "ABV", destination: "LOS", date: "2026-12-28", timeOfDay: null, airline: null, message: opts.message ?? "ABV-LOS 28 Dec" }
  );
  return r.reply;
}

describe("the quote sent to the group", () => {
  beforeEach(() => ["log", "warn", "error"].forEach((m) => jest.spyOn(console, m as "log").mockImplementation(() => {})));
  afterEach(() => { jest.restoreAllMocks(); });

  it("prices from the airlines' own sites, no link, no mention of crane", async () => {
    const reply = await quote((a) => (a.airline === "ARIK" ? { error: "Arik Air doesn't offer ABV to LOS in its search list." } : { options: [flight(a.airline === "AIRPEACE" ? "Air Peace" : a.airline === "AERO" ? "Aero Contractors" : "Ibom Air", 150000)] }));
    expect(reply).toMatch(/air peace/i);
    expect(reply).toMatch(/ibom/i);
    expect(reply).not.toMatch(/\/go\/|https?:|crane|arik|waiting/i);
  });
  it("one that couldn't be read is named, never linked or called 'no flights'", async () => {
    const reply = await quote((a) => (a.airline === "AIRPEACE" ? { options: [flight("Air Peace", 150000)] } : { error: "The airline's portal is busy with another search" }));
    expect(reply).toMatch(/Couldn't reach: .*Arik Air/);
    expect(reply).not.toMatch(/\/go\/|https?:/);
    const only = await quote(() => ({ error: "The airline's portal is busy with another search" }), { message: "arik ABV-LOS 28 Dec" });
    expect(only).toMatch(/Couldn't reach: Arik Air/);
    expect(only).not.toMatch(/No Arik Air flights|https?:/);
  });
  it("Overland: its own fares, or named, never a link", async () => {
    const own = await quote((a) => (a.airline === "OVERLAND" ? { options: [flight("Overland Airways", 210000)] } : { options: [] }), { message: "overland ABV-LOS 28 Dec", overlandFlies: true });
    expect(own).toMatch(/overland/i);
    expect(own).toMatch(/210,000/);
    expect(own).not.toMatch(/https?:/);
    const off = await quote(() => ({ error: "The Overland computer is off" }), { message: "overland ABV-LOS 28 Dec", overlandFlies: true });
    expect(off).toMatch(/Couldn't reach: Overland Airways/);
    expect(off).not.toMatch(/https?:|computer/);
    expect(await quote(() => ({ options: [] }), { message: "overland ABV-LOS 28 Dec", overlandFlies: true })).toMatch(/no .*flights|Overland Airways/i);
  });
  it("the website's chat still sends links", async () => {
    expect(await quote(() => ({}), { deadline: false })).toMatch(/\/go\/ap\//);
  });
});
