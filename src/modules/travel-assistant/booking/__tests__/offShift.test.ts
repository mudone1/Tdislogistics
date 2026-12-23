import { expect, it, jest } from "@jest/globals";
jest.mock("../../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
import { withOffShift } from "../offShift";

it("signed out until the shift ends or they sign in; expired ones are dropped", () => {
  const two = withOffShift(withOffShift([{ userId: "old", until: 5 }], "a", 100, 10), "b", 100, 10);
  expect(two.map((o) => o.userId)).toEqual(["a", "b"]);
  expect(withOffShift(two, "a", null, 10)).toEqual([{ userId: "b", until: 100 }]);
  expect(withOffShift(two, "a", 200, 10)).toHaveLength(2);
});
