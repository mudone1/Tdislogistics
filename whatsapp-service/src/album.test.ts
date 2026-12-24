import { afterEach, expect, it, vi } from "vitest";
import { sendAlbum } from "./album";

// A 1x1 PNG, so Baileys can build real picture messages.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
type Relayed = { jid: string; message: any; id?: string };
function sock(failAt = -1) {
  const relayed: Relayed[] = [];
  const sendMessage = vi.fn(async () => undefined);
  return {
    relayed, sendMessage,
    s: {
      user: { id: "234:1@s.whatsapp.net" },
      waUploadToServer: vi.fn(async () => ({ mediaUrl: "https://mmg.whatsapp.net/x", directPath: "/x" })),
      relayMessage: vi.fn(async (jid: string, message: any, o: { messageId?: string }) => { if (relayed.length === failAt) throw new Error("gone"); relayed.push({ jid, message, id: o.messageId }); return o.messageId!; }),
      sendMessage,
    } as any,
  };
}
afterEach(() => vi.restoreAllMocks());

it("two pictures as one album, the caption on the first", async () => {
  const { s, relayed } = sock();
  const id = await sendAlbum(s, "g@g.us", [png, png], "281,571.4");
  expect(relayed).toHaveLength(3);
  expect(relayed[0].message.albumMessage).toMatchObject({ expectedImageCount: 2 });
  expect(relayed.slice(1).map((r) => r.message.imageMessage.caption ?? "")).toEqual(["281,571.4", ""]);
  for (const r of relayed.slice(1)) expect(r.message.messageContextInfo.messageAssociation).toMatchObject({ associationType: 1, parentMessageKey: { id: relayed[0].id, remoteJid: "g@g.us" } });
  expect(id).toBe(relayed[1].id);
});

it("an upload that fails sends nothing; a second picture that fails goes alone", async () => {
  const bad = sock();
  bad.s.waUploadToServer = vi.fn(async () => { throw new Error("upload"); });
  await expect(sendAlbum(bad.s, "g@g.us", [png, png])).rejects.toThrow();
  expect(bad.relayed).toHaveLength(0);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const late = sock(2);
  await sendAlbum(late.s, "g@g.us", [png, png], "x");
  expect(late.sendMessage).toHaveBeenCalledTimes(1);
});
