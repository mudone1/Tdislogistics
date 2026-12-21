import { describe, expect, it, vi } from "vitest";

const read = vi.fn();
vi.mock("./assistantClient", () => ({ sendDocumentImage: (...a: unknown[]) => read(...a) }));
vi.mock("./depositTracking", () => ({ handleDepositScreenshot: async () => null }));
vi.mock("./monitoring", () => ({ isPaused: () => false, replyText: (key: string) => key }));
import { handleIncomingImage } from "./imageHandler";

function run(hasExplicitCommand: boolean) {
  const sendText = vi.fn(async () => undefined);
  const sender = { sendText, recordExtraction: vi.fn(), markInbound: vi.fn() } as never;
  read.mockResolvedValueOnce({ kind: "NONE", reply: null });
  return handleIncomingImage({ chatId: "g@g.us", isGroup: true, senderName: "A", buffer: Buffer.from("x"), mimeType: "image/jpeg", hasExplicitCommand, messageId: "m1", skipDepositTracking: true }, sender).then(() => sendText);
}

describe("X on a picture with nothing to read", () => {
  it("says so, instead of staying silent", async () => {
    const sendText = await run(true);
    expect(sendText).toHaveBeenCalledWith("g@g.us", "doc.photo_nothing_found");
  });
  it("stays silent on an ordinary group picture", async () => {
    const sendText = await run(false);
    expect(sendText).not.toHaveBeenCalled();
  });
});
