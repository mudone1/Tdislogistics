import { describe, it, expect, jest, beforeAll, beforeEach } from "@jest/globals";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
jest.mock("../../ai/llmClient", () => ({ visionJsonCompletion: jest.fn() }));

import { DailyLimitReached } from "../../ai/aiUsage";
import { PICTURE_PROMPT, readPictureOnce, splitAnswers, type ReadStore } from "../pictureOnce";

const NONE = { id: { isIdDocument: false }, ticket: { isTicket: false }, payment: { isPaymentReceipt: false }, note: { isNote: false }, issued: { issued: false } };
const ID = { ...NONE, id: { isIdDocument: true, readable: true, fullName: "OBI ADA", firstName: "ADA", lastName: "OBI", dateOfBirth: "1990-01-02" } };
const PIC = "data:image/jpeg;base64,AAAA";

let clock = 0;
const rows = new Map<string, { value: string; createdAt: Date }>();
const store: ReadStore = {
  claim: async (k) => (rows.has(k) ? false : (rows.set(k, { value: "reading", createdAt: new Date(clock) }), true)),
  get: async (k) => rows.get(k) ?? null,
  save: async (k, value) => void (rows.has(k) && (rows.get(k)!.value = value)),
  drop: async (k, value, at) => void (rows.get(k)?.value === value && (!at || rows.get(k)!.createdAt.getTime() === at.getTime()) && rows.delete(k)),
  clear: async (before) => rows.forEach((r, k) => r.createdAt < before && rows.delete(k)),
};
const read = jest.fn<(p: string, i: string[]) => Promise<string>>();
const sleep = async (ms: number) => {
  clock += ms;
  await new Promise((r) => setImmediate(r));
};
const allowed = jest.fn<() => Promise<boolean>>();
const deps = { store, read, allowed, sleep, now: () => clock };

beforeAll(() => void (process.env.CONNECTOR_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64")));
beforeEach(() => {
  rows.clear();
  read.mockReset();
  allowed.mockReset().mockResolvedValue(true);
  clock = 1_000_000_000_000;
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("one AI request a picture (TDIS, 2026-12-30)", () => {
  it("asks all five questions at once", () => {
    for (const k of ["id", "ticket", "payment", "note", "issued"]) expect(PICTURE_PROMPT).toContain(`TASK "${k}"`);
    for (const k of ["isIdDocument", "isTicket", "isPaymentReceipt", "isNote", "Payment Summary"]) expect(PICTURE_PROMPT).toContain(k);
  });

  it("both numbers at the same moment: one request, the same answer", async () => {
    read.mockImplementation(async () => {
      await sleep(3000);
      return JSON.stringify(ID);
    });
    const [a, b] = await Promise.all([readPictureOnce(PIC, deps), readPictureOnce(PIC, deps)]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(b).toEqual(a);
    expect(JSON.parse(a!.id).lastName).toBe("OBI");
  });

  it("sent again later: no request; after a day it is read again", async () => {
    read.mockResolvedValue(JSON.stringify(NONE));
    await readPictureOnce(PIC, deps);
    await readPictureOnce(PIC, deps);
    expect(read).toHaveBeenCalledTimes(1);
    clock += 25 * 3_600_000;
    await readPictureOnce(PIC, deps);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("another picture is read on its own", async () => {
    read.mockResolvedValue(JSON.stringify(NONE));
    await readPictureOnce(PIC, deps);
    await readPictureOnce("data:image/jpeg;base64,BBBB", deps);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("names and birth dates are never kept in plain text", async () => {
    read.mockResolvedValue(JSON.stringify(ID));
    await readPictureOnce(PIC, deps);
    const kept = [...rows.values()].map((r) => r.value).join();
    expect(kept).not.toMatch(/OBI|1990/);
    expect(kept.length).toBeGreaterThan(50);
  });

  it("a failed read is an error, is not kept, and the other number tries", async () => {
    read.mockRejectedValueOnce(new Error("Every AI provider failed")).mockResolvedValue(JSON.stringify(ID));
    const [a, b] = await Promise.allSettled([readPictureOnce(PIC, deps), readPictureOnce(PIC, deps)]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("fulfilled");
  });

  it("an unusable answer gives null and is not kept", async () => {
    read.mockResolvedValue('{"id":{"isIdDocument":false}}');
    expect(await readPictureOnce(PIC, deps)).toBeNull();
    expect(rows.size).toBe(0);
  });

  it("a claim left by a request that died is taken over", async () => {
    read.mockResolvedValue(JSON.stringify(NONE));
    await readPictureOnce(PIC, deps);
    const row = [...rows.values()][0]!;
    row.value = "reading";
    row.createdAt = new Date(clock - 70_000);
    expect(await readPictureOnce(PIC, deps)).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("no database: still read", async () => {
    read.mockResolvedValue(JSON.stringify(NONE));
    const broken = { ...store, claim: async () => Promise.reject(new Error("down")) };
    expect(await readPictureOnce(PIC, { ...deps, store: broken })).not.toBeNull();
  });

  it("past today's limit: kept answers are given, new pictures aren't read", async () => {
    read.mockResolvedValue(JSON.stringify(NONE));
    await readPictureOnce(PIC, deps);
    allowed.mockResolvedValue(false);
    expect(await readPictureOnce(PIC, deps)).not.toBeNull();
    await expect(readPictureOnce("data:image/jpeg;base64,CCCC", deps)).rejects.toBeInstanceOf(DailyLimitReached);
    expect(read).toHaveBeenCalledTimes(1);
    allowed.mockResolvedValue(true);
    expect(await readPictureOnce("data:image/jpeg;base64,CCCC", deps)).not.toBeNull();
  });

  it("text round the JSON is ignored", () => {
    expect(splitAnswers("```json\n" + JSON.stringify(NONE) + "\n```")).not.toBeNull();
    expect(splitAnswers("sorry")).toBeNull();
  });
});
