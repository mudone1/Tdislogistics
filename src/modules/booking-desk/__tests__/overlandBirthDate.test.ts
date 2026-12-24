import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const started: { legs: { leadDateOfBirth?: string }[] | null; additionalPassengers: { firstName: string; dateOfBirth?: string }[] }[] = [];
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/modules/staff/airlineLogins", () => ({ toDeskAirline: (a: string) => a, bookingLoginsFor: async () => [{ userId: "u", name: "Staff" }] }));
jest.mock("@/modules/booking-desk/internalAuth", () => ({ bookingDeskAuthorized: () => true }));
jest.mock("@/modules/travel-assistant/booking/startBookOnHold", () => ({ startBookOnHold: async (input: never) => { started.push(input); return { jobId: "", status: "PENDING" }; } }));
import { POST } from "@/app/api/assistant/booking-desk/book/route";

const ada = { title: "Mrs", firstName: "Ada", lastName: "Obi" };
const send = (passengers: object[], airline = "OVERLAND") => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ userId: "u", request: { airline, origin: "AKR", destination: "ABV", date: "2027-01-05", phone: "08012345678", email: "a@b.com", passengers } }) }));
beforeEach(() => { started.length = 0; });

describe("Overland adults without a date of birth", () => {
  it("get one from 1980 to 1990; a given one is kept", async () => {
    expect((await send([ada, { ...ada, firstName: "Uche" }, { ...ada, firstName: "Ngozi", dateOfBirth: "1962-03-04" }])).status).toBe(202);
    const job = started[0]!;
    expect(job.legs![0]!.leadDateOfBirth).toMatch(/^19(8\d|90)-\d\d-\d\d$/);
    expect(job.additionalPassengers[0]!.dateOfBirth).toMatch(/^19(8\d|90)-\d\d-\d\d$/);
    expect(job.additionalPassengers[1]!.dateOfBirth).toBe("1962-03-04");
  });
  it("never made up for a child, and other airlines are unchanged", async () => {
    expect((await send([ada, { ...ada, firstName: "Kid", type: "CHILD" }])).status).toBe(400);
    expect(started).toHaveLength(0);
    await send([ada], "ARIK");
    expect(started[0]!.legs).toBeNull();
  });
});
