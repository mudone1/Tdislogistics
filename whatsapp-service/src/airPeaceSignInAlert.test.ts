import { describe, expect, it, vi } from "vitest";
import { BookingDesk, type DeskApi } from "./bookingDesk";

const ROOM = "room@g.us";

function desk(room: string | null, alerts: ({ since: string; reason: string } | null)[], active = true) {
  const sent: { chatId: string; text: string }[] = [];
  const api = { airPeaceSignInAlert: vi.fn(async () => alerts.shift() ?? null) } as unknown as DeskApi;
  const d = new BookingDesk(
    api,
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async () => {}, groupName: async () => "", active: () => active },
    { get: () => room, set: () => false }
  );
  return { d, api, sent };
}

describe("Air Peace sign-in alert", () => {
  it("posted once to the control room", async () => {
    const { d, sent } = desk(ROOM, [{ since: "2026-12-21T20:15:00Z", reason: "x" }, null]);
    await d.checkAirPeaceSignIn();
    await d.checkAirPeaceSignIn();
    expect(sent).toHaveLength(1);
    expect(sent[0].chatId).toBe(ROOM);
    expect(sent[0].text).toContain("Air Peace needs a sign-in");
    expect(sent[0].text).toContain("9:15 PM");
  });

  it("not taken by a desk with no control room, or not connected", async () => {
    for (const [room, active] of [[null, true], [ROOM, false]] as const) {
      const { d, api, sent } = desk(room, [{ since: "2026-12-21T20:15:00Z", reason: "x" }], active);
      await d.checkAirPeaceSignIn();
      expect(api.airPeaceSignInAlert).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
    }
  });

  it("a failed check is only logged", async () => {
    const { d, sent } = desk(ROOM, []);
    (d as unknown as { api: DeskApi }).api.airPeaceSignInAlert = vi.fn(async () => {
      throw new Error("connector down");
    });
    await expect(d.checkAirPeaceSignIn()).resolves.toBeUndefined();
    expect(sent).toEqual([]);
  });
});
