import { describe, expect, it, vi } from "vitest";
import { BookingDesk, type DeskApi } from "./bookingDesk";

const ROOM = "room@g.us";

type Alert = { name: string; since: string; reason: string };
function desk(room: string | null, alerts: Alert[][], active = true) {
  const sent: { chatId: string; text: string }[] = [];
  const api = { craneSignInAlerts: vi.fn(async () => alerts.shift() ?? []) } as unknown as DeskApi;
  const d = new BookingDesk(
    api,
    { sendText: async (chatId, text) => void sent.push({ chatId, text }), sendImage: async () => {}, groupName: async () => "", active: () => active },
    { get: () => room, set: () => false }
  );
  return { d, api, sent };
}

const refused = (name: string): Alert => ({ name, since: "2026-12-21T20:15:00Z", reason: `${name} didn't accept the saved login. The page says: "Invalid password".` });

describe("airline sign-in alerts", () => {
  it("posted once to the control room", async () => {
    const { d, sent } = desk(ROOM, [[refused("Air Peace"), refused("Ibom Air")], []]);
    await d.checkCraneSignIns();
    await d.checkCraneSignIns();
    expect(sent.map((s) => s.chatId)).toEqual([ROOM, ROOM]);
    expect(sent[0].text).toContain("Air Peace needs a sign-in");
    expect(sent[0].text).toContain("9:15 PM");
    expect(sent[0].text).toContain('The page says: "Invalid password"');
    expect(sent[0].text).toContain("update the Air Peace login on the Airline Connector page");
    expect(sent[1].text).toContain("Ibom Air needs a sign-in");
  });

  it("not taken by a desk with no control room, or not connected", async () => {
    for (const [room, active] of [[null, true], [ROOM, false]] as const) {
      const { d, api, sent } = desk(room, [[refused("Aero Contractors")]], active);
      await d.checkCraneSignIns();
      expect(api.craneSignInAlerts).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
    }
  });

  it("a failed check is only logged", async () => {
    const { d, sent } = desk(ROOM, []);
    (d as unknown as { api: DeskApi }).api.craneSignInAlerts = vi.fn(async () => {
      throw new Error("connector down");
    });
    await expect(d.checkCraneSignIns()).resolves.toBeUndefined();
    expect(sent).toEqual([]);
  });
});
