import { describe, it, expect } from "vitest";
import { LoginPool, type PoolState } from "./loginPool";

const memory = () => {
  let s: PoolState = { group: null, staff: {}, out: [] };
  return { load: () => s, save: (n: PoolState) => void (s = n) };
};

describe("who may set the login group (TDIS, 2026-12-18)", () => {
  it("the admin number, or +2348022954809; nobody else", () => {
    const pool = new LoginPool(memory(), () => "2348000000001");
    expect(pool.setGroup("g1@g.us", ["x@lid", "2349999999999@s.whatsapp.net"])).toBe(false);
    expect(pool.group()).toBeNull();
    expect(pool.setGroup("g1@g.us", ["x@lid", "2348022954809@s.whatsapp.net"])).toBe(true);
    expect(pool.group()).toBe("g1@g.us");
    expect(pool.setGroup("g2@g.us", ["2348000000001@s.whatsapp.net"])).toBe(true);
    expect(pool.group()).toBe("g2@g.us");
  });
});
