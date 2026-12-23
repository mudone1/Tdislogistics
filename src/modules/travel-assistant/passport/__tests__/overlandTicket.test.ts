import { describe, it, expect, jest, beforeEach } from "@jest/globals";

const vision = jest.fn<(...args: unknown[]) => Promise<string>>();
jest.mock("../../ai/llmClient", () => ({ visionJsonCompletion: (...a: unknown[]) => vision(...a) }));
import { parseTicketImage } from "../TicketParser";

// X on an Overland ticket gave no reply: its PNR and ticket number don't have
// the usual shapes, so the ticket was dropped (TDIS, 2026-12-19).
describe("names from an Overland ticket", () => {
  beforeEach(() => {
    vision.mockReset();
  });
  const img = Buffer.from("x");
  const answer = (o: object) => vision.mockResolvedValue(JSON.stringify({ isTicket: true, readable: true, passengerNames: ["MISS. ADA OBI"], ...o }));

  it("PNR ending in a letter, ticket number starting with letters", async () => {
    answer({ pnr: "1234567A", ticketNumber: "OLA0012345678" });
    expect(await parseTicketImage(img, "image/jpeg")).toEqual({ isTicket: true, readable: true, passengerNames: ["MISS. ADA OBI"], pnr: "1234567A", ticketNumber: "OLA0012345678" });
  });
  it("a 13-digit number is still never a PNR", async () => {
    answer({ pnr: "7252108185858", ticketNumber: null });
    expect(await parseTicketImage(img, "image/jpeg")).toMatchObject({ pnr: null, ticketNumber: "7252108185858" });
  });
  it("no known identifier: still a ticket, but names only on X", async () => {
    answer({ pnr: null, ticketNumber: null });
    expect(await parseTicketImage(img, "image/jpeg")).toMatchObject({ isTicket: true, readable: false });
    expect(await parseTicketImage(img, "image/jpeg", { namesEnough: true })).toMatchObject({ isTicket: true, readable: true, passengerNames: ["MISS. ADA OBI"] });
  });
  it("Overland booking ref with a letter inside (2994F75A, pending hold, 2026-12-21)", async () => {
    answer({ pnr: "2994F75A", ticketNumber: null });
    expect(await parseTicketImage(img, "image/jpeg")).toMatchObject({ isTicket: true, readable: true, pnr: "2994F75A" });
  });
  it("a reference that fits no format is still not a PNR", async () => {
    answer({ pnr: "29-94F", ticketNumber: null });
    expect(await parseTicketImage(img, "image/jpeg")).toMatchObject({ isTicket: true, readable: false, pnr: null });
  });
});
