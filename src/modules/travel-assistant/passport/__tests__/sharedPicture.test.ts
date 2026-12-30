import { describe, it, expect, jest, beforeEach } from "@jest/globals";

const once = jest.fn<(url: string) => Promise<Record<string, string> | null>>();
const vision = jest.fn<(...a: unknown[]) => Promise<string>>();
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
jest.mock("../../ai/llmClient", () => ({ visionJsonCompletion: (...a: unknown[]) => vision(...a) }));
jest.mock("../pictureOnce", () => ({ readPictureOnce: (u: string) => once(u) }));

import { DailyLimitReached } from "../../ai/aiUsage";
import { readIssuedTicket } from "@/modules/booking-desk/issuedTicket";
import { parseUnknownDocumentImage } from "../DocumentParser";

const answers = (o: object = {}) =>
  Object.fromEntries(
    Object.entries({ id: { isIdDocument: false }, ticket: { isTicket: false }, payment: { isPaymentReceipt: false }, note: { isNote: false }, issued: { issued: false }, ...o }).map(([k, v]) => [k, JSON.stringify(v)])
  );
const ordinary = { checkTicket: false, checkNote: true, checkPayment: true };
const look = (opts = ordinary) => parseUnknownDocumentImage(Buffer.from("x"), "image/jpeg", opts);
const ticket = { isTicket: true, readable: true, passengerNames: ["ADA OBI"], pnr: "AB12CD", ticketNumber: null };
const note = { isNote: true, bookingPage: false, readable: true, passengers: [{ name: "Ada Obi", dateOfBirth: null }] };

beforeEach(() => {
  once.mockReset();
  vision.mockReset();
});

describe("a picture sent without X", () => {
  it.each([
    ["nothing", {}, "NONE"],
    ["an ID", { id: { isIdDocument: true, readable: true, fullName: "OBI ADA", firstName: "ADA", lastName: "OBI" } }, "ID"],
    ["a ticket: silent, never a name list", { ticket, note }, "NONE"],
    ["a hold", { ticket: { ...ticket, onHold: true } }, "TICKET"],
    ["a payment slip", { payment: { isPaymentReceipt: true, readable: true, amount: 5000 } }, "PAYMENT"],
    ["a name list", { note }, "NOTE"],
    ["a booking page's names: silent", { note: { ...note, bookingPage: true } }, "NONE"],
  ])("%s", async (_n, o, kind) => {
    once.mockResolvedValue(answers(o));
    expect((await look()).kind).toBe(kind);
    expect(vision).not.toHaveBeenCalled();
  });

  it("an unusable shared answer: read separately, as before", async () => {
    once.mockResolvedValue(null);
    vision.mockResolvedValue('{"isNote":false}');
    expect((await look()).kind).toBe("NONE");
    expect(vision).toHaveBeenCalledTimes(4);
  });

  it("past today's limit: silent, and nothing else is asked", async () => {
    once.mockRejectedValue(new DailyLimitReached());
    expect((await look()).kind).toBe("NONE");
    expect(vision).not.toHaveBeenCalled();
  });

  it("the AI out of credit is still an error", async () => {
    once.mockRejectedValue(new Error("Every AI provider failed"));
    await expect(look()).rejects.toThrow("Every AI provider failed");
  });
});

it("with X the separate reads are kept", async () => {
  vision.mockResolvedValue(JSON.stringify(ticket));
  expect((await look({ ...ordinary, checkTicket: true })).kind).toBe("TICKET");
  expect(once).not.toHaveBeenCalled();
});

describe("issued tickets", () => {
  const issued = { issued: true, airline: "UNITED", pnr: "AGXLQO", passengers: ["ADA OBI"], amount: 231000, currency: "NGN" };
  it("use the shared answer", async () => {
    once.mockResolvedValue(answers({ issued }));
    expect(await readIssuedTicket("data:image/png;base64,AA")).toMatchObject({ pnr: "AGXLQO", amount: 231000 });
    once.mockResolvedValue(answers());
    expect(await readIssuedTicket("data:image/png;base64,AA")).toBeNull();
    expect(vision).not.toHaveBeenCalled();
  });
  it("R / open tkt reads the picture on its own", async () => {
    vision.mockResolvedValue(JSON.stringify({ ...issued, issued: false }));
    expect((await readIssuedTicket("data:image/png;base64,AA", { anyStatus: true }))?.pnr).toBe("AGXLQO");
    expect(once).not.toHaveBeenCalled();
  });
});
