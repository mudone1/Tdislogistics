import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { JUST_POSTED_MS, PaymentConfirmations, memoryConfirmationStore, readAnswer, type ConfirmationIO } from "./paymentConfirmations";
import { PaymentSlips, SLIP_WAIT_MS, memorySlipStore } from "./paymentSlips";
import { generateWAMessageFromContent, proto } from "@whiskeysockets/baileys";
import { quotedSlip, slipRef } from "./slipRef";
import { TEMPLATES } from "../../src/modules/whatsapp-ops/templates/catalog";

const ROOM = "room@g.us";
const NAMES: Record<string, string> = { "don@g.us": "Don's group", "dom@g.us": "Dominion Travels", "dap@g.us": "Daprano" };
const pay = (amount: number, bank: string | null, reference: string | null = null, sender: string | null = "Ade Bello") => ({ amount, bank, sender, reference });
const settle = () => vi.advanceTimersByTimeAsync(0);

function setup(store = memoryConfirmationStore(), over: Partial<ConfirmationIO> = {}) {
  const sent: { to: string; text: string; id: string }[] = [];
  const stickers: string[] = [];
  const io: ConfirmationIO = {
    on: () => true,
    sendText: async (to, text) => {
      sent.push({ to, text, id: `m${sent.length + 1}` });
      return `m${sent.length}`;
    },
    sendSticker: async (to) => {
      stickers.push(to);
      return "s";
    },
    groupName: async (id) => NAMES[id] ?? "",
    groups: async () => [{ id: "x@g.us", name: "TDIS" }, { id: ROOM, name: "TDIS Payment Confirmation " }],
    say: (key, vars) => TEMPLATES.find((t) => t.key === key)!.defaultText.replace(/\{(\w+)\}/g, (_, k: string) => vars[k]),
    ...over,
  };
  const c = new PaymentConfirmations(io, store);
  const last = () => sent.at(-1)!.text;
  return { c, sent, stickers, last, store };
}

describe("payment confirmation group (TDIS, 2026-12-20)", () => {
  it("switched off: nothing is posted or confirmed, and what was waiting is kept", async () => {
    let on = true;
    const { c, sent, stickers } = setup(undefined, { on: () => on });
    const slip = (amount: number, reference: string) => ({ amount, reference, bank: "Zenith Bank", sender: null }) as never;
    c.received("don@g.us", [slip(1000, "REF00001")]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    on = false;
    c.received("dom@g.us", [slip(2000, "REF00002")]);
    c.resume();
    expect(await c.answer("1", null)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(stickers).toEqual([]);
    on = true;
    expect(await c.answer("1", null)).toBe(true);
    expect(stickers).toEqual(["don@g.us"]);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    for (const m of ["error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const apart = () => vi.advanceTimersByTimeAsync(JUST_POSTED_MS);

  it("one payment: asks, 1 confirms it and sends the sticker to the group that paid", async () => {
    const { c, sent, stickers, last } = setup();
    c.received("don@g.us", [pay(700000, "Zenith Bank")]);
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(ROOM);
    expect(last()).toBe("Hi OM, kindly confirm payment on *Don's group*.\n\nAmount: *₦700,000*\nBank: *Zenith Bank*\nFrom: Ade Bello\n\nReply:\n*1* to confirm\n*2* to disregard");
    expect(await c.answer("1", null)).toBe(true);
    expect(stickers).toEqual(["don@g.us"]);
    expect(last()).toBe("✅ Confirmed: *Don's group*, ₦700,000");
    await c.answer("1", null);
    expect(stickers).toHaveLength(1);
    expect(last()).toContain("Already confirmed");
  });
  it("2 disregards it, without a sticker; First Bank is for the Manager", async () => {
    const { c, stickers, last } = setup();
    c.received("don@g.us", [pay(911053.75, "First Bank")]);
    await settle();
    expect(last()).toMatch(/^Hi Manager, .*[\s\S]*₦911,053\.75[\s\S]*First Bank/);
    await c.answer("2", null);
    expect(stickers).toEqual([]);
    expect(last()).toBe("Disregarded: *Don's group*, ₦911,053.75");
  });
  it("more waiting: one list of all, a number confirms one, and the next list leaves it out", async () => {
    const { c, stickers, last } = setup();
    c.received("don@g.us", [pay(700000, "Zenith Bank")]);
    await settle();
    c.received("dom@g.us", [pay(153000, "First Bank", null, null)]);
    await settle();
    expect(last()).toContain("1. *Don's group*: ₦700,000, Zenith Bank, from Ade Bello\n2. *Dominion Travels*: ₦153,000, First Bank\n");
    await apart();
    await c.answer("2", null);
    expect(stickers).toEqual(["dom@g.us"]);
    c.received("dap@g.us", [pay(50000, "Zenith Bank")]);
    await settle();
    expect(last()).toContain("1. *Don's group*");
    expect(last()).toContain("2. *Daprano*");
    expect(last()).not.toContain("Dominion");
    await apart();
    await c.answer("no 1", null);
    await c.answer("2", null);
    expect(stickers).toEqual(["dom@g.us", "dap@g.us"]);
    await c.answer("7", null);
    expect(last()).toBe("There is no number 7 on the list.");
  });
  it("a number right after the list changed isn't guessed; replying to a message always counts for that one", async () => {
    const { c, sent, stickers, last } = setup();
    c.received("don@g.us", [pay(700000, "Zenith Bank")]);
    await settle();
    const first = sent[0].id;
    c.received("dom@g.us", [pay(153000, "First Bank")]);
    await settle();
    await c.answer("2", null); // meant "disregard" for the first message?
    expect(stickers).toEqual([]);
    expect(last()).toContain("list changed");
    await c.answer("2", first);
    expect(last()).toContain("Disregarded: *Don's group*");
    expect(stickers).toEqual([]);
  });
  const ref = (id: string) => slipRef({ key: { id, remoteJid: "don@g.us", participant: "p@lid" } }, { imageMessage: { caption: "paid", mimetype: "image/jpeg", jpegThumbnail: Buffer.from("thumb") } })!;
  it("the sticker replies to the slip of the payment confirmed, also after a restart", async () => {
    const tagged: (string | undefined)[] = [];
    const over = { sendSticker: async (_: string, slip?: { id: string }) => (tagged.push(slip?.id), "s") };
    const { c, store } = setup(undefined, over);
    c.received("don@g.us", [{ ...pay(1000, "Zenith Bank"), slip: ref("A") }, { ...pay(2000, "Zenith Bank"), slip: ref("B") }, { ...pay(3000, "Zenith Bank"), slip: ref("C") }]);
    await settle();
    await c.answer("2", null);
    expect(tagged).toEqual(["B"]);
    await setup(store, over).c.answer("1 and 3", null);
    expect(tagged).toEqual(["B", "A", "C"]);
  });
  it("WhatsApp gets a real reply: the slip's id, who posted it, and its preview", () => {
    const quoted = quotedSlip("don@g.us", JSON.parse(JSON.stringify(ref("A"))));
    const sent = generateWAMessageFromContent("don@g.us", proto.Message.fromObject({ stickerMessage: { mimetype: "image/webp" } }), { userJid: "bot@s.whatsapp.net", quoted });
    const info = sent.message!.stickerMessage!.contextInfo!;
    expect(info.stanzaId).toBe("A");
    expect(info.participant).toBe("p@lid");
    expect(info.quotedMessage!.imageMessage!.caption).toBe("paid");
    expect(Buffer.from(info.quotedMessage!.imageMessage!.jpegThumbnail!).toString()).toBe("thumb");
    const pdf = slipRef({ key: { id: "P" } }, { documentMessage: { fileName: "Receipt.pdf", mimetype: "application/pdf" } })!;
    expect(quotedSlip("x@s.whatsapp.net", pdf).message!.documentMessage!.fileName).toBe("Receipt.pdf");
  });
  it("chatter, and replies to other messages, are left alone", async () => {
    const { c, sent } = setup();
    c.received("don@g.us", [pay(1000, "Zenith Bank")]);
    await settle();
    for (const t of ["ok", "seen 1 alert", "700,000 naira entered", "1st one", "+2348031234567"]) expect([t, await c.answer(t, null)]).toEqual([t, false]);
    expect(await c.answer("1", "other")).toBe(false);
    expect(sent).toHaveLength(1);
  });
  it("the same slip twice is listed once, and flagged if it comes back after confirming", async () => {
    const { c, sent, last } = setup();
    c.received("don@g.us", [pay(1000, "Zenith Bank", "REF-0001-22")]);
    await settle();
    c.received("dom@g.us", [pay(1000, "Zenith Bank", "ref 000122")]);
    await settle();
    expect(sent).toHaveLength(1);
    await c.answer("1", null);
    c.received("dom@g.us", [pay(1000, "Zenith Bank", "REF000122")]);
    await settle();
    expect(last()).toContain("⚠️ same slip already confirmed");
  });
  it("a sticker that fails leaves the payment waiting", async () => {
    let up = false;
    const { c, last } = setup(undefined, { sendSticker: async () => { if (!up) throw new Error("down"); return "s"; } });
    c.received("don@g.us", [pay(1000, "Zenith Bank")]);
    await settle();
    await c.answer("1", null);
    expect(last()).toContain("Not confirmed");
    up = true;
    await c.answer("1", null);
    expect(last()).toContain("✅ Confirmed");
  });
  it("a restart keeps the list; an unsent post goes out once the group is found", async () => {
    const store = memoryConfirmationStore();
    const off = setup(store, { groups: async () => [] });
    off.c.received("don@g.us", [pay(1000, "Zenith Bank")]);
    await settle();
    expect(off.sent).toHaveLength(0);
    vi.clearAllTimers();
    const on = setup(store);
    on.c.resume();
    await settle();
    expect(on.sent).toHaveLength(1);
    const again = setup(store);
    again.c.resume();
    await settle();
    expect(again.sent).toHaveLength(0);
    expect(again.c.isGroup(ROOM)).toBe(true);
    await again.c.answer("1", null);
    expect(again.stickers).toEqual(["don@g.us"]);
  });
  it("two groups with that name: none is used", async () => {
    const { c, sent } = setup(undefined, { groups: async () => [{ id: "a@g.us", name: "TDIS payment confirmation" }, { id: "b@g.us", name: "tdis payment confirmation" }] });
    c.received("don@g.us", [pay(1000, "Zenith Bank")]);
    await settle();
    expect(sent).toHaveLength(0);
  });
  it("reads answers", () => {
    expect(readAnswer("1.")).toEqual({ numbers: [1], no: false });
    expect(readAnswer("1, 3")).toEqual({ numbers: [1, 3], no: false });
    expect(readAnswer("No 2")).toEqual({ numbers: [2], no: true });
    expect(readAnswer("disregard 2")).toEqual({ numbers: [2], no: true });
  });
  it("the sticker is a WhatsApp sticker file", () => {
    const f = readFileSync(join(__dirname, "..", "assets", "payment-confirmed.webp"));
    expect(f.subarray(8, 12).toString()).toBe("WEBP");
    expect(f.length).toBeLessThan(100_000);
  });

  it("from the slips: after the thank-you, all of them, and none when a refund is mentioned", async () => {
    const order: string[] = [];
    const store = memorySlipStore();
    const make = () => new PaymentSlips(async () => (order.push("thanks"), true), store, () => true, SLIP_WAIT_MS, (g, p) => order.push(`${g} ${p.map((x) => x.amount).join("+")}`));
    const slips = make();
    slips.slip("don@g.us", pay(1, "Zenith Bank"));
    slips.slip("don@g.us", pay(2, "Zenith Bank"));
    slips.slip("dom@g.us", pay(3, "Zenith Bank"));
    slips.heard("dom@g.us", "refund");
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS);
    expect(order).toEqual(["thanks", "don@g.us 1+2"]);
    slips.slip("dap@g.us", pay(4, "First Bank"));
    vi.clearAllTimers(); // restart (this also sets the test clock back)
    make().resume();
    await vi.advanceTimersByTimeAsync(SLIP_WAIT_MS * 2);
    expect(order.slice(2)).toEqual(["thanks", "dap@g.us 4"]);
  });
});
