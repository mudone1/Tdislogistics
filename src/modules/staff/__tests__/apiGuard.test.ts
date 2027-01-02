import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const mockStaff = jest.fn<(req: Request, opts?: { admin?: boolean }) => Promise<unknown>>();
jest.mock("../staffAuth", () => ({
  requireStaff: (req: Request, opts?: { admin?: boolean }) => mockStaff(req, opts),
  staffErrorResponse: () => ({ status: 401 }),
}));

import { guarded, pictureLink, pictureLinkValid } from "../apiGuard";

const KEY = "test-internal-key";
const req = (headers: Record<string, string> = {}) => ({ method: "GET", url: "https://x.test/api/balances", headers: { get: (n: string) => headers[n] ?? null } }) as unknown as Request;
const handler = jest.fn(() => ({ status: 200 }) as Response);

beforeEach(() => {
  process.env.CONNECTOR_SERVICE_API_KEY = KEY;
  handler.mockClear();
  mockStaff.mockReset();
  mockStaff.mockRejectedValue(new Error("Sign in required"));
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("guarded", () => {
  it.each(["staff", "admin"] as const)("%s: a stranger is refused and nothing runs", async (level) => {
    expect((await guarded(level, handler)(req(), {})).status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("the bot's key doesn't open staff or admin addresses", async () => {
    expect((await guarded("staff", handler)(req({ "x-internal-api-key": KEY }), {})).status).toBe(401);
    expect((await guarded("admin", handler)(req({ "x-internal-api-key": KEY }), {})).status).toBe(401);
  });

  it("signed-in staff get through; admin addresses ask for an admin", async () => {
    mockStaff.mockResolvedValue({ id: "1" });
    expect((await guarded("staff", handler)(req(), {})).status).toBe(200);
    expect(mockStaff.mock.calls[0][1]).toEqual({ admin: false });
    await guarded("admin", handler)(req(), {});
    expect(mockStaff.mock.calls[1][1]).toEqual({ admin: true });
  });

  it("staffOrBot: the bot's key or staff, nobody else once enforced", async () => {
    const g = guarded("staffOrBot", handler, { botKeyEnforced: true });
    expect((await g(req({ "x-internal-api-key": KEY }), {})).status).toBe(200);
    expect((await g(req({ "x-internal-api-key": "wrong-internal-ke" }), {})).status).toBe(401);
    expect((await g(req(), {})).status).toBe(401);
    mockStaff.mockResolvedValue({ id: "1" });
    expect((await g(req(), {})).status).toBe(200);
  });

  it("staffOrBot before enforcement: let through and logged", async () => {
    expect((await guarded("staffOrBot", handler, { botKeyEnforced: false })(req(), {})).status).toBe(200);
    expect(console.warn).toHaveBeenCalled();
  });
});

describe("ticket picture links", () => {
  const full = (l: string) => `https://x.test${l}`;
  it("work for their own booking, for a week", () => {
    const now = Date.now();
    const link = pictureLink("job1", { now });
    expect(pictureLinkValid("job1", full(link), now)).toBe(true);
    expect(pictureLinkValid("job2", full(link), now)).toBe(false);
    expect(pictureLinkValid("job1", full(link), now + 8 * 86_400_000)).toBe(false);
    expect(pictureLink("job1", { part: 2 })).toContain("part=2");
    expect(pictureLinkValid("job1", full(pictureLink("job1", { part: 2 })))).toBe(true);
  });
  it("don't work bare, with a longer life written in, or with no key set", () => {
    expect(pictureLinkValid("job1", full("/api/assistant/book-hold/job1/screenshot"))).toBe(false);
    expect(pictureLinkValid("job1", full(pictureLink("job1").replace(/exp=\d+/, `exp=${Date.now() + 9e9}`)))).toBe(false);
    delete process.env.CONNECTOR_SERVICE_API_KEY;
    expect(pictureLinkValid("job1", full(pictureLink("job1")))).toBe(false);
  });
});

// Open on purpose. Anything else must check who is calling.
const PUBLIC = new Set([
  "admin/domestic-routes", // GET: which airline flies where; PUT asks for its own key
  "assistant/book-hold/[id]/screenshot", // signed links, above
  "auction/join", // the one-time code is the check; tries are limited
  "auction/photo/[id]", // product pictures, for <img> tags
  "flights/search", // the public flight search, rate limited
  "staff/signup-status",
  "voice-takes", // the explainer pages' own recordings
]);

describe("every API address checks who is calling", () => {
  const root = join(process.cwd(), "src/app/api");
  const routes = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /route\.tsx?$/.test(f)).map((f) => join(root, f));

  it.each(routes.map((f) => [relative(root, f).replace(/\\/g, "/").replace(/\/route\.tsx?$/, ""), f]))("%s", (name, file) => {
    const text = readFileSync(file, "utf8");
    const checks = /\bguarded\("|\brequireStaff\(|\brequireSignedIn\(|\brequireBidder\(|\bbookingDeskAuthorized\(|\brequireOps\w*\(|\bopsRoute\(|\bwithOps\w*\(/.test(text);
    expect(checks || PUBLIC.has(name as string)).toBe(true);
    // guarded() needs Node: in an edge route it breaks the whole website build (2026-12-24).
    if (/\bguarded\("/.test(text)) expect(text).not.toMatch(/runtime = "edge"/);
    // Wrapped files leave no method outside the wrapper.
    if (/\bguarded\("/.test(text)) expect(text).not.toMatch(/export (async )?function (GET|POST|PUT|PATCH|DELETE)\b/);
  });
});
