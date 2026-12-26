import { describe, it, expect, vi } from "vitest";
import { proto } from "@whiskeysockets/baileys";
import { correctBotMessage, correctedAmount, editSentMessage, isMember, withAmount, type CorrectDeps } from "./correctCommand";

const CAPTION = "501,998\n*Kindly confirm the itinerary before advising issuance*\nTicket time limit: Sat 26 Dec, 11:00 PM";
const msg = { chatJid: "g@g.us", quotedId: "OURS", quotedText: CAPTION, amount: "910,998", group: "TEST GROUP" };
const SENT = 1_000_000;

function deps(over: Partial<CorrectDeps> = {}) {
  return {
    sentAt: vi.fn(async (_c: string, id: string) => (id === "OURS" ? SENT : null)),
    isStaff: vi.fn(async () => true),
    edit: vi.fn(async (_t: string) => {}),
    tellControlRoom: vi.fn(async (_t: string) => {}),
    now: () => SENT + 60_000,
    ...over,
  };
}

describe("'correct 910,998' replying to a bot message", () => {
  it("reads the amount, only as a reply and only as a command", () => {
    for (const t of ["correct 910,998", "Correct 910998", "correct to ₦910,998", "correct price: N910,998.", "@2348012345678 correct 910,998"]) expect(correctedAmount(t, "A")).toBe("910,998");
    expect(correctedAmount("correct 280,571.40", "A")).toBe("280,571.4");
    for (const t of ["correct", "that is correct", "correct 910,98", "correct 2", "correct 910,998 please book", "is 910,998 correct"]) expect(correctedAmount(t, "A")).toBeNull();
    expect(correctedAmount("correct 910,998", null)).toBeNull();
  });
  it("changes the amount and nothing else", () => {
    expect(withAmount(CAPTION, "910,998")).toBe(CAPTION.replace("501,998", "910,998"));
    expect(withAmount("Amount payable: ₦24,000.50\nPay by 11:00", "30,000")).toBe("Amount payable: ₦30,000\nPay by 11:00");
    expect(withAmount("281,571.4, kindly note that Overland booking attracts 1k extra.", "300,000")).toBe("300,000, kindly note that Overland booking attracts 1k extra.");
    expect(withAmount("7:00 AM – ₦98,000\n9:00 AM – ₦120,000", "1,000")).toBeNull();
    expect(withAmount("FUBQUJ", "1,000")).toBeNull();
  });
  it("edits it and says nothing", async () => {
    const d = deps();
    expect(await correctBotMessage(msg, d)).toBe("corrected");
    expect(d.edit.mock.calls).toEqual([[CAPTION.replace("501,998", "910,998")]]);
    expect(d.tellControlRoom).not.toHaveBeenCalled();
  });
  it("leaves customers' tries and others' messages alone", async () => {
    const customer = deps({ isStaff: async () => false });
    expect(await correctBotMessage(msg, customer)).toBe("not_staff");
    const theirs = deps();
    expect(await correctBotMessage({ ...msg, quotedId: "THEIRS" }, theirs)).toBe("not_ours");
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const unknown = deps({ isStaff: async () => { throw new Error("offline"); } });
    expect(await correctBotMessage(msg, unknown)).toBe("failed");
    for (const d of [customer, theirs, unknown]) expect(d.edit).not.toHaveBeenCalled();
  });
  it("too late, unclear or refused: only the control room hears", async () => {
    const late = deps({ now: () => SENT + 15 * 60_000 + 1 });
    expect(await correctBotMessage(msg, late)).toBe("too_late");
    const unclear = deps();
    expect(await correctBotMessage({ ...msg, quotedText: "FUBQUJ" }, unclear)).toBe("no_single_amount");
    for (const d of [late, unclear]) {
      expect(d.edit).not.toHaveBeenCalled();
      expect(d.tellControlRoom).toHaveBeenCalledTimes(1);
    }
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const refused = deps({ edit: async () => { throw new Error("offline"); } });
    expect(await correctBotMessage(msg, refused)).toBe("failed");
    expect(refused.tellControlRoom).toHaveBeenCalledTimes(1);
  });
  it("knows staff by number or privacy id, on any of their devices", () => {
    const members = [{ id: "111@lid", jid: "2340000000001@s.whatsapp.net", lid: "111@lid" }];
    expect(isMember(["g@g.us", "111:7@lid"], members)).toBe(true);
    expect(isMember([null, "2340000000001@s.whatsapp.net"], members)).toBe(true);
    expect(isMember(["222@lid", undefined], members)).toBe(false);
  });
  it("sends the edit as WhatsApp does: a caption stays a picture's", async () => {
    const relayMessage = vi.fn(async (..._a: unknown[]) => "x");
    const sock = { user: { id: "2340000000009:1@s.whatsapp.net", name: "bot" }, relayMessage } as never;
    const id = await editSentMessage(sock, "g@g.us", "OURS", "910,998", true);
    const [jid, content, opts] = relayMessage.mock.calls[0] as [string, proto.IMessage, Record<string, unknown>];
    expect(jid).toBe("g@g.us");
    expect(content.protocolMessage).toMatchObject({ key: { remoteJid: "g@g.us", fromMe: true, id: "OURS" }, type: 14, editedMessage: { imageMessage: { caption: "910,998" } } });
    expect(opts).toEqual({ messageId: id, additionalAttributes: { edit: "1" } });
    await editSentMessage(sock, "g@g.us", "OURS", "910,998", false);
    expect((relayMessage.mock.calls[1]![1] as proto.IMessage).protocolMessage?.editedMessage).toMatchObject({ extendedTextMessage: { text: "910,998" } });
  });
});
