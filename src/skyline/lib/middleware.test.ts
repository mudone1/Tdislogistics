import { describe, expect, it } from "vitest";
import { isSkylineHost, skylinePath } from "@/middleware";

describe("Skyline subdomain routing (src/middleware.ts)", () => {
  it("recognises Skyline hosts", () => {
    expect(isSkylineHost("skyline.tdislogistics.com", "")).toBe(true);
    expect(isSkylineHost("skyline.localhost:4611", "")).toBe(true);
    expect(isSkylineHost("Tdis-Skyline.vercel.app", "tdis-skyline.vercel.app, flights.example.com")).toBe(true);
    expect(isSkylineHost("tdislogistics.vercel.app", "tdis-skyline.vercel.app")).toBe(false);
    expect(isSkylineHost("localhost:3000", "")).toBe(false);
    expect(isSkylineHost(null, "")).toBe(false);
  });

  it("maps Skyline-host paths into /skyline and keeps the dashboard out", () => {
    expect(skylinePath("/")).toBe("/skyline");
    expect(skylinePath("/airlines/ea_logo.svg")).toBe("/skyline/airlines/ea_logo.svg");
    expect(skylinePath("/skyline/brand/tdis-logo.jpeg")).toBeNull();
    expect(skylinePath("/api/skyline/search")).toBeNull();
    expect(skylinePath("/_next/data/x.json")).toBeNull();
    expect(skylinePath("/api/balances")).toBe("404");
    expect(skylinePath("/go/airpeace")).toBe("/skyline/go/airpeace"); // no such Skyline page → 404 page
  });
});
