import { beforeEach, describe, expect, it, jest } from "@jest/globals";

// app_config as one table in memory: a write only lands on the value it was read from.
const rows = new Map<string, string>();
const pause = () => new Promise((r) => setTimeout(r, 1));
jest.mock("../../../../airline-connectors/storage/prismaClient", () => ({
  prisma: {
    appConfig: {
      findUnique: async (q: { where: { module_key: { key: string } } }) => { await pause(); const value = rows.get(q.where.module_key.key); return value === undefined ? null : { value }; },
      updateMany: async (q: { where: { key: string; value: string }; data: { value: string } }) => { await pause(); if (rows.get(q.where.key) !== q.where.value) return { count: 0 }; rows.set(q.where.key, q.data.value); return { count: 1 }; },
      create: async (q: { data: { key: string; value: string } }) => { await pause(); if (rows.has(q.data.key)) throw new Error("unique"); rows.set(q.data.key, q.data.value); },
    },
  },
}));
import { claimVerification, closeVerification, openVerification, readVerifications } from "../overlandVerification";

beforeEach(() => rows.clear());

describe("two staff at the same moment", () => {
  it("only one gets the check", async () => {
    await openVerification("job-a1b2", "hcaptcha", "the flight list", "PC");
    const got = await Promise.all(["Florence", "Musa", "Ada"].map((name) => claimVerification("job-a1b2", { id: name, name })));
    expect(got.map((g) => g.result).sort()).toEqual(["taken", "taken", "yours"]);
    const owner = (await readVerifications("job-a1b2"))[0]!.assigned!.name;
    expect(got.filter((g) => g.result === "taken").every((g) => g.request!.assigned!.name === owner)).toBe(true);
  });
  it("bookings never share a check", async () => {
    await openVerification("job-a1b2", "hcaptcha", "the flight list", "PC");
    await openVerification("job-c3d4", "imperva", "the itinerary", "PC");
    await claimVerification("job-a1b2", { id: "f", name: "Florence" });
    await closeVerification("job-a1b2", "completed");
    expect((await readVerifications("job-c3d4"))[0]).toMatchObject({ assigned: null, outcome: null });
  });
});
