interface Pic { id: string; jobId: string; messageId: string; ticketNumbers: string[]; amount: number | null; passengers: string | null; pnr: string; airline: string; deletedAt: Date | null; voidedAt: Date | null; restoredAt: Date | null }
const pics: Pic[] = [];
const job = { airline: "AIRPEACE", ticketStatus: "ISSUED", issuedAmount: 0 as number | null, issuedPassengers: null as string | null, groupName: "Mike Travels" };

jest.mock("@/lib/prisma", () => {
  const db = {
    bookingJob: {
      findUnique: async () => ({ ...job }),
      update: async ({ data }: { data: object }) => Object.assign(job, data),
    },
    deskTicketPicture: {
      findUnique: async ({ where }: { where: { messageId: string } }) => pics.find((p) => p.messageId === where.messageId) ?? null,
      create: async ({ data }: { data: object }) => pics.push({ id: `p${pics.length}`, deletedAt: null, voidedAt: null, restoredAt: null, ...data } as Pic),
      findMany: async ({ where }: { where: { deletedAt?: null } }) => pics.filter((p) => !("deletedAt" in where) || !p.deletedAt),
      update: async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(pics.find((p) => p.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: { id: string | { in: string[] }; deletedAt?: null }; data: object }) => {
        const hit = pics.filter((p) => (typeof where.id === "string" ? p.id === where.id : where.id.in.includes(p.id)) && (!("deletedAt" in where) || !p.deletedAt));
        hit.forEach((p) => Object.assign(p, data));
        return { count: hit.length };
      },
    },
    waParticipant: { findFirst: async () => ({ displayName: "Kingsley" }) },
    airlineWallet: { findUnique: async () => ({ currentBalance: 1_000_000, lastSuccessfulSync: new Date("2026-12-24T09:00:00Z") }) },
    $transaction: async (f: (tx: unknown) => unknown): Promise<unknown> => f(db),
  };
  return { prisma: db };
});

import { issuedFigures, keepTicketPicture, voidDeletedPicture } from "../voidedTicket";

const post = (messageId: string, over: { ticketNumbers?: string[]; amount?: number | null; passengers?: string[] } = {}) =>
  keepTicketPicture({ jobId: "j", pnr: "1M33FF", messageId, chatId: "g", ticketNumbers: [], passengers: ["ADA OBI"], amount: 122100, ...over });

beforeEach(() => {
  pics.length = 0;
  Object.assign(job, { ticketStatus: "ISSUED", issuedAmount: 122100, issuedPassengers: "ADA OBI" });
});

describe("a deleted ticket picture", () => {
  it("voids the ticket once, with its price and who deleted it", async () => {
    await post("m1");
    expect(await voidDeletedPicture("m1", "x@lid")).toMatchObject({ status: "voided", pnr: "1M33FF", amount: 122100, deletedBy: "Kingsley", group: "Mike Travels", balance: { amount: 1_000_000 } });
    expect(job.ticketStatus).toBe("VOIDED");
    expect(await voidDeletedPicture("m1", "x@lid")).toEqual({ status: "not_ticket" });
  });

  it("ignores any other deleted message", async () => {
    expect(await voidDeletedPicture("chat", null)).toEqual({ status: "not_ticket" });
    expect(job.ticketStatus).toBe("ISSUED");
  });

  it("does not void while another picture of the same ticket is posted", async () => {
    await post("m1");
    await post("m2");
    expect(job.issuedAmount).toBe(122100);
    expect(await voidDeletedPicture("m1", null)).toEqual({ status: "still_posted", pnr: "1M33FF" });
    expect(job.ticketStatus).toBe("ISSUED");
    expect((await voidDeletedPicture("m2", null)).status).toBe("voided");
  });

  it("voids one passenger's ticket and leaves the other issued", async () => {
    await post("m1", { ticketNumbers: ["7102409259208"], amount: 100000 });
    await post("m2", { ticketNumbers: ["7102409259209"], amount: 50000, passengers: ["BEN OBI"] });
    expect(job.issuedAmount).toBe(150000);
    expect(await voidDeletedPicture("m2", null)).toMatchObject({ status: "voided", amount: 50000, passengers: "BEN OBI" });
    expect(job).toMatchObject({ ticketStatus: "ISSUED", issuedAmount: 100000, issuedPassengers: "ADA OBI" });
  });

  it("is no longer counted as voided when the picture is posted again", async () => {
    await post("m1");
    await voidDeletedPicture("m1", null);
    expect(await post("m2")).toBe(true);
    expect(pics[0]!.restoredAt).toBeInstanceOf(Date);
    expect(await post("m2")).toBe(false); // delivered twice
  });
});

it("gives no total when a ticket's price couldn't be read", () => {
  expect(issuedFigures([{ ticketNumbers: ["1"], amount: 5, passengers: null }, { ticketNumbers: ["2"], amount: null, passengers: null }]).amount).toBeNull();
});
