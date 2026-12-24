import { beforeEach, describe, expect, it, vi } from "vitest";
import { deletedMeanwhile, messageDeleted, voidedNotice, type VoidedTicket } from "./voidedTickets";

const ticket: VoidedTicket = {
  status: "voided",
  pnr: "1M33FF",
  airline: "AIRPEACE",
  group: "Mike Travels",
  passengers: "ADA OBI",
  ticketNumbers: ["7102409259208"],
  amount: 122100,
  deletedBy: "Kingsley",
  balance: { amount: 1_000_000, readAt: "2026-12-24T09:00:00.000Z" },
  since: "2026-12-24T10:00:00.000Z",
  reading: true,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const run = (...answers: Response[]) => {
  const tell = vi.fn(async (_: string) => undefined);
  const fetch = vi.fn(async () => answers.shift() ?? json({ balance: null }));
  return { tell, fetch, io: { tell, fetch: fetch as never, wait: async () => undefined } };
};

beforeEach(() => {
  process.env.CONNECTOR_SERVICE_API_KEY = "test";
});

describe("the voided ticket notice", () => {
  it("shows the ticket and says when the price is back", () => {
    const text = voidedNotice(ticket, 1_122_100);
    for (const part of ["1M33FF", "Air Peace", "7102409259208", "₦122,100", "Mike Travels", "by Kingsley", "Balance now: ₦1,122,100", "price is back"]) expect(text).toContain(part);
  });
  it("asks for a check when the balance didn't move by the price", () => {
    expect(voidedNotice(ticket, 1_000_000)).toContain("check the void on the portal");
    expect(voidedNotice(ticket, 900_000)).toContain("-₦100,000");
  });
  it("says so when the balance couldn't be read again", () => {
    expect(voidedNotice(ticket, null)).toContain("couldn't be read again");
  });
});

describe("a deleted message", () => {
  it("tells once, after the balance was read again", async () => {
    const r = run(json(ticket), json({ balance: null }), json({ balance: 1_122_100 }));
    await messageDeleted("m1", "x@lid", r.io);
    expect(r.tell).toHaveBeenCalledTimes(1);
    expect(r.tell.mock.calls[0]![0]).toContain("Balance now: ₦1,122,100");
  });
  it("still tells when the balance never comes", async () => {
    const r = run(json(ticket));
    await messageDeleted("m2", null, r.io);
    expect(r.tell.mock.calls[0]![0]).toContain("couldn't be read again");
  });
  it("says nothing for an ordinary message or a second picture", async () => {
    const r = run(json({ status: "not_ticket" }), json({ status: "still_posted", pnr: "1M33FF" }));
    await messageDeleted("m3", null, r.io);
    await messageDeleted("m4", null, r.io);
    expect(r.tell).not.toHaveBeenCalled();
  });
  it("tries again when the site doesn't answer", async () => {
    const r = run(json({}, 502), json({ ...ticket, reading: false }));
    await messageDeleted("m5", null, r.io);
    expect(r.tell).toHaveBeenCalledTimes(1);
  });
  it("voids a picture deleted while it was still being read", async () => {
    const r = run(json({ status: "not_ticket" }), json({ ...ticket, reading: false }));
    await messageDeleted("m6", null, r.io);
    await deletedMeanwhile("m6", r.io);
    await deletedMeanwhile("never-deleted", r.io);
    expect(r.tell).toHaveBeenCalledTimes(1);
  });
});
