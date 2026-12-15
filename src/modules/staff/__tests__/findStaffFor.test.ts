import { describe, it, expect, jest, beforeEach } from "@jest/globals";

const rows = new Map<string, { id: string; email: string; status: string }>();
jest.mock("@/lib/prisma", () => ({
  prisma: {
    staffAccount: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
        [...rows.values()].find((r) => (where.id ? r.id === where.id : r.email === where.email)) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { id: string } }) => {
        const row = rows.get(where.id)!;
        rows.delete(where.id);
        const moved = { ...row, id: data.id };
        rows.set(data.id, moved);
        return moved;
      },
    },
  },
}));

import { findStaffFor } from "../staffAuth";

describe("staff row for a signed-in login", () => {
  beforeEach(() => {
    rows.clear();
    rows.set("old-id", { id: "old-id", email: "a.agboola@tdislogistics.com", status: "APPROVED" });
  });

  it("same login: found by id", async () => {
    expect((await findStaffFor({ userId: "old-id", email: "a.agboola@tdislogistics.com" }))?.id).toBe("old-id");
  });

  it("login re-created with the same email: the row moves to the new id, still approved", async () => {
    const row = await findStaffFor({ userId: "new-id", email: "A.Agboola@tdislogistics.com" });
    expect(row).toEqual({ id: "new-id", email: "a.agboola@tdislogistics.com", status: "APPROVED" });
    expect(rows.has("old-id")).toBe(false);
  });

  it("someone new: no row", async () => {
    expect(await findStaffFor({ userId: "x", email: "new@tdislogistics.com" })).toBeNull();
  });
});
