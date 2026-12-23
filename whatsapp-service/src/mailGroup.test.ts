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
  it("the mail first, then every address alone, in order", async () => {
    const r = await ask({ mail: "MAIL", emails: ["to@a.b", "c1@a.b", "c2@a.b"] });
    expect(r.sent).toEqual(["MAIL", "to@a.b", "c1@a.b", "c2@a.b"]);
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
