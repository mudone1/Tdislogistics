import { describe, expect, it, vi } from "vitest";
import { answerDraft, isDraftRequest, type MailDraft } from "./mailGroup";

async function ask(answer: MailDraft | Error) {
  const sent: string[] = [];
  const room: string[] = [];
  const api = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  await answerDraft(
    { chatId: "g", text: "draft refund", quotedText: "", ticket: async () => "data:image/png;base64,AA" },
    { sendText: async (_c, t) => sent.push(t), tellControlRoom: async (t) => room.push(t) },
    api
  );
  return { sent, room, api };
}

describe("airline mail drafts", () => {
  it("only messages that start with draft", () => {
    expect(["Draft United suspend", "draft reschedule 25 dec"].every(isDraftRequest)).toBe(true);
    expect(["open tkt", "the draft is ready", "drafted it"].some(isDraftRequest)).toBe(false);
  });
  it("the subject, the mail, then every address alone, in order", async () => {
    const r = await ask({ subject: "SUBJECT", mail: "MAIL", emails: ["to@a.b", "c1@a.b", "c2@a.b"] });
    expect(r.sent).toEqual(["SUBJECT", "MAIL", "to@a.b", "c1@a.b", "c2@a.b"]);
    expect(r.api).toHaveBeenCalledWith({ text: "draft refund", quoted: "", image: "data:image/png;base64,AA" });
  });
  it("says what is missing", async () => {
    expect((await ask({ missing: ["the PNR"] })).sent[0]).toContain("1. the PNR");
  });
  it("the technical reason goes to the control room, not the group", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await ask(new Error("HTTP 500 boom"));
    expect(r.sent.join()).not.toContain("boom");
    expect(r.room.join()).toContain("boom");
  });
});

it("two drafts asked for together: each mail is followed by its own addresses", async () => {
  const sent: string[] = [];
  const io = { sendText: async (_: string, text: string) => void (await new Promise((r) => setTimeout(r, 2)), sent.push(text)), tellControlRoom: async () => null };
  const ask = (n: string) => answerDraft({ chatId: "g", text: "draft void", quotedText: "", ticket: async () => null }, io, async () => ({ mail: "mail " + n, emails: [n + "1", n + "2"] }));
  await Promise.all([ask("a"), ask("b")]);
  expect(sent).toEqual(["mail a", "a1", "a2", "mail b", "b1", "b2"]);
});
