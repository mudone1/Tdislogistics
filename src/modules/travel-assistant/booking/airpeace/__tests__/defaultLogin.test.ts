import { describe, expect, it, jest } from "@jest/globals";
jest.mock("../../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
import { defaultFirst, forQuotes } from "../defaultLogin";

const l = (userId: string, free = true) => ({ userId, free });
describe("the bot's default login on an airline (TDIS, 2026-12-28)", () => {
  it("goes first, the others after it in their order", () => {
    expect(defaultFirst([l("a"), l("b"), l("c")], "c").map((x) => x.userId)).toEqual(["c", "a", "b"]);
    expect(defaultFirst([l("a"), l("b")], null).map((x) => x.userId)).toEqual(["a", "b"]);
  });
  it("is the only one a quote uses, unless it can't be used at all", () => {
    expect(forQuotes([l("c"), l("a")], "c").map((x) => x.userId)).toEqual(["c"]);
    expect(forQuotes([l("c", false), l("a")], "c")).toEqual([]);
    expect(forQuotes([l("a"), l("b", false)], "c").map((x) => x.userId)).toEqual(["a"]);
    expect(forQuotes([l("a"), l("b", false)], null).map((x) => x.userId)).toEqual(["a"]);
  });
});
