import { beforeEach, describe, expect, it, jest } from "@jest/globals";

process.env.CONNECTOR_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

type Row = { id: string; userId: string; airline: string; encryptedUsername: string; encryptedPassword: string; updatedAt: Date; connectionStatus: string };
let rows: Row[] = [];
let office: Record<string, { encryptedUsername: string; encryptedPassword: string; passwordUpdatedAt: Date | null }> = {};

jest.mock("../../storage/prismaClient", () => ({
  prisma: {
    userAirlineCredential: {
      findMany: async ({ where }: { where: { airline: { in: string[] } } }) => rows.filter((r) => where.airline.in.includes(r.airline)),
      updateMany: async ({ where, data }: { where: { id: string; encryptedPassword: string }; data: Partial<Row> }) => {
        const hit = rows.filter((r) => r.id === where.id && r.encryptedPassword === where.encryptedPassword);
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
  },
}));
jest.mock("../../storage/AirlineWalletRepository", () => ({
  AirlineWalletRepository: {
    getSettings: async (a: string) => office[a] ?? null,
    upsertSettings: async (a: string, d: object) => Object.assign(office[a]!, d),
  },
}));

import { decryptSecret, encryptSecret } from "../CredentialService";
import { checkMessage, CHECK_LIMIT_MS, readSignInFailure, shownStatus } from "../loginCheck";
import { passwordStillSaved, updateCopies } from "../savedLogins";

const at = (min: number) => new Date(Date.UTC(2026, 11, 28, 6, min));
const row = (id: string, airline: string, u: string, p: string, min = 0): Row => ({ id, userId: id, airline, encryptedUsername: encryptSecret(u), encryptedPassword: encryptSecret(p), updatedAt: at(min), connectionStatus: "CONFIGURED" });
const pw = (id: string) => decryptSecret(rows.find((r) => r.id === id)!.encryptedPassword);

beforeEach(() => {
  rows = [];
  office = {};
});

describe("a login saved by several staff (TDIS, 2026-12-28)", () => {
  it("gives every copy, and the office's, the accepted password", async () => {
    rows = [row("a", "RANO", "AGENT1", "new", 5), row("b", "RANO", " agent1", "old"), row("c", "RANO", "AGENT2", "other"), row("d", "ENUGU", "AGENT1", "old")];
    office.RANO = { encryptedUsername: encryptSecret("agent1"), encryptedPassword: encryptSecret("old"), passwordUpdatedAt: null };
    expect(await updateCopies("RANO", { username: "AGENT1", password: "new" }, at(5))).toBe(2);
    expect([pw("a"), pw("b"), pw("c"), pw("d")]).toEqual(["new", "new", "other", "old"]);
    expect(decryptSecret(office.RANO.encryptedPassword)).toBe("new");
  });
  it("leaves a copy saved later alone", async () => {
    rows = [row("a", "RANO", "AGENT1", "new", 5), row("b", "RANO", "AGENT1", "newer", 6)];
    expect(await updateCopies("RANO", { username: "AGENT1", password: "new" }, at(5))).toBe(0);
    expect(pw("b")).toBe("newer");
  });
  it("treats United and United USF as one portal", async () => {
    rows = [row("a", "UNITED", "X", "new", 5), row("b", "UNITED_USF", "X", "old")];
    expect(await updateCopies("UNITED", { username: "X", password: "new" }, at(5))).toBe(1);
  });
  it("knows a password nobody has saved any more", async () => {
    rows = [row("a", "AIRPEACE", "X", "new")];
    expect(await passwordStillSaved("AIRPEACE", { username: "x", password: "old" })).toBe(false);
    expect(await passwordStillSaved("AIRPEACE", { username: "x", password: "new" })).toBe(true);
  });
});

describe("the airline's answer", () => {
  const refused = (name: string, m: string) => Object.assign(new Error(m), { name });
  it("is a refusal only in the airline's own words", () => {
    expect(readSignInFailure(refused("PasswordRefused", 'Air Peace refused it. The page says: "INCORRECT_PASSWORD"'))).toEqual({ outcome: "refused", words: "INCORRECT_PASSWORD" });
    expect(readSignInFailure(new Error(`The airline didn't sign in with this login (AgentLoginBS: still on the sign-in page). The page says: "Invalid login". Please check the login's password, or whether the airline has locked it.`)).outcome).toBe("refused");
    expect(readSignInFailure(new Error(`The airline didn't sign in with this login (AgentLoginBS: still on the sign-in page). Please check the login's password, or whether the airline has locked it.`)).outcome).toBe("unclear");
    expect(readSignInFailure(new Error("ValueJet login didn't go through: Invalid credentials")).outcome).toBe("refused");
    expect(readSignInFailure(new Error("ValueJet login didn't go through — check the saved ValueJet email and password")).outcome).toBe("unclear");
    expect(readSignInFailure(new Error("Air Peace didn't accept the saved login.")).outcome).toBe("unclear");
  });
  it("is told plainly", () => {
    expect(checkMessage("Air Peace", { outcome: "accepted" })).toBeNull();
    expect(checkMessage("Air Peace", { outcome: "refused", words: "INCORRECT_PASSWORD" })).toContain("INCORRECT_PASSWORD");
  });
  it("doesn't check for ever", () => {
    const r = { connectionStatus: "CHECKING", lastTestError: null, updatedAt: at(0) };
    expect(shownStatus(r, "Arik Air", +at(1)).status).toBe("CHECKING");
    expect(shownStatus(r, "Arik Air", +at(0) + CHECK_LIMIT_MS + 1).status).toBe("CONFIGURED");
  });
});
