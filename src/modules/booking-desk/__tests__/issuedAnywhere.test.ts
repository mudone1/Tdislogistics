import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const mockCount = jest.fn<(q: { where: Record<string, unknown> }) => Promise<number>>();
const mockFindFirst = jest.fn<(q: { where: Record<string, unknown> }) => Promise<{ id: string; ticketStatus: string } | null>>();
const mockUpdate = jest.fn<(q: { where: unknown; data: Record<string, unknown> }) => Promise<unknown>>();
jest.mock("@/lib/prisma", () => ({
  prisma: {
    bookingJob: {
      count: (q: never) => mockCount(q),
      findFirst: (q: never) => mockFindFirst(q),
      update: (q: never) => mockUpdate(q),
    },
  },
}));
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ visionJsonCompletion: jest.fn() }));

import { deskHasOpenBookings, recordIssuedTicket } from "../issuedTicket";

// Held in the ticketers group, ticket posted in the customer's group (TDIS, 2026-12-25).
describe("a ticket posted in another chat than its hold", () => {
  beforeEach(() => jest.resetAllMocks());

  it("pictures are read while any desk hold is open, whichever chat made it", async () => {
    mockCount.mockResolvedValue(1);
    expect(await deskHasOpenBookings()).toBe(true);
    const where = mockCount.mock.calls[0]![0].where;
    expect(where).not.toHaveProperty("sessionKey");
    expect(where).toMatchObject({ createdBy: { startsWith: "booking-desk:" }, status: "SUCCESS" });
    mockCount.mockResolvedValue(0);
    expect(await deskHasOpenBookings()).toBe(false);
  });

  it("the hold is found by its PNR alone and marked issued", async () => {
    mockFindFirst.mockResolvedValue({ id: "j1", ticketStatus: "BOOKED" });
    expect(await recordIssuedTicket({ pnr: "AB6YQ4", passengers: ["A B"], amount: 150000, currency: "NGN" })).toEqual({ status: "recorded", jobId: "j1", pnr: "AB6YQ4" });
    expect(mockFindFirst.mock.calls[0]![0].where).toEqual({ pnr: "AB6YQ4", createdBy: { startsWith: "booking-desk:" }, status: "SUCCESS" });
    expect(mockUpdate.mock.calls[0]![0].data).toMatchObject({ ticketStatus: "ISSUED", issuedAmount: 150000 });
  });

  it("a ticket the bot didn't book is left alone", async () => {
    mockFindFirst.mockResolvedValue(null);
    expect(await recordIssuedTicket({ pnr: "ZZZZZZ", passengers: [], amount: null, currency: null })).toEqual({ status: "no_match", pnr: "ZZZZZZ" });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
