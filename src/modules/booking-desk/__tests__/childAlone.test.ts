import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const started: { title?: string; legs: unknown; additionalPassengers: { type: string }[] }[] = [];
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/modules/staff/airlineLogins", () => ({ toDeskAirline: (a: string) => a, bookingLoginsFor: async () => [{ userId: "u", name: "Staff" }] }));
jest.mock("@/modules/booking-desk/internalAuth", () => ({ bookingDeskAuthorized: () => true }));
jest.mock("@/modules/travel-assistant/booking/startBookOnHold", () => ({ startBookOnHold: async (input: never) => { started.push(input); return { jobId: "", status: "PENDING" }; } }));
import { POST } from "@/app/api/assistant/booking-desk/book/route";
import { planPassengers } from "@/modules/travel-assistant/booking/airpeace/AirPeaceBookOnHold";
import { leadChildOf } from "@/modules/travel-assistant/booking/leadChild";
import { rebookAnswer } from "../rebook";

// One adult and two children on Arik, one cheap seat left: the children's own
// ticket had the 4-year-old as an adult (TDIS, 2026-12-27).
const child = { type: "CHILD", title: "Master", firstName: "Obi", lastName: "Ade", dateOfBirth: "2022-07-23" };
const sister = { type: "CHILD", title: "Miss", firstName: "Ada", lastName: "Ade", dateOfBirth: "2024-10-23" };
const baby = { type: "INFANT", title: "Miss", firstName: "Eno", lastName: "Ade", dateOfBirth: "2026-05-01" };
const send = async (passengers: object[], airline = "ARIK") => {
  const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ userId: "u", request: { airline, origin: "PHC", destination: "ABV", date: "2027-01-10", phone: "08012345678", email: "a@b.com", passengers } }) }));
  return { status: res.status, error: ((await res.json()) as { error?: string }).error };
};
beforeEach(() => { started.length = 0; });

describe("a ticket with no adult on it", () => {
  it.each(["AIRPEACE", "ARIK", "AERO", "IBOM", "VALUEJET"])("%s: the first child goes as a child, with the date of birth", async (airline) => {
    expect((await send([child, sister], airline)).status).toBe(202);
    const job = started[0]!;
    expect(job.title).toBe("Mstr");
    expect(leadChildOf(job.legs)).toEqual({ type: "CHILD", dateOfBirth: "2022-07-23" });
    const plan = planPassengers({ origin: "PHC", destination: "ABV", departureDate: "2027-01-10", passenger: { title: job.title, firstName: "Obi", lastName: "Ade", mobileNumber: "", email: "", ...leadChildOf(job.legs) }, additionalPassengers: job.additionalPassengers } as never, "Arik Air");
    expect(plan.adults).toHaveLength(0);
    expect(plan.children.map((c) => c.firstName)).toEqual(["Obi", "Ada"]);
    expect(plan.seats).toBe(2);
  });

  it.each(["UNITED", "ENUGU", "RANO", "XEJET", "OVERLAND"])("%s's site needs an adult: nothing is started", async (airline) => {
    expect((await send([child, sister], airline)).error).toMatch(/without an adult/);
    expect(started).toHaveLength(0);
  });

  it("an infant never goes without an adult, on any airline", async () => {
    expect((await send([baby])).error).toMatch(/infant can't be booked without an adult/);
    expect((await send([child, baby], "AIRPEACE")).error).toMatch(/infant/);
    expect(started).toHaveLength(0);
  });

  it("with an adult first, nothing changes", async () => {
    await send([{ title: "Mrs", firstName: "Bola", lastName: "Ade" }, child]);
    expect(started[0]!.legs).toBeNull();
    expect(leadChildOf(null)).toBeNull();
  });

  it("rebook keeps the first child a child", () => {
    const got = rebookAnswer({ airline: "ARIK", ticketStatus: "HELD", departureDate: "2027-01-10", preferredDepartureTime: "12:00", returnDate: null, holdExpiresAt: "2026-12-28T21:02:00.000Z", cabinClass: "ECONOMY", title: "Mstr", firstName: "Obi", lastName: "Ade", additionalPassengers: [], legs: [{ origin: "PHC", destination: "ABV", date: "2027-01-10", time: null, leadType: "CHILD", leadDateOfBirth: "2022-07-23" }] } as never, new Date("2026-12-29T09:00:00Z"));
    expect(got).toMatchObject({ status: "ready", request: { passengers: [{ title: "Master", type: "CHILD", dateOfBirth: "2022-07-23" }] } });
  });
});
