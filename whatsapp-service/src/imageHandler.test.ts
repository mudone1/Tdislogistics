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

describe("a picture that couldn't be read (TDIS, 2026-12-23)", () => {
  it.each([true, false])("tells the control room only (X: %s)", async (hasExplicitCommand) => {
    const sendText = vi.fn(async () => undefined);
    const reportReadFailure = vi.fn(async () => undefined);
    read.mockRejectedValueOnce(new Error("Every AI provider failed"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await handleIncomingImage(
      { chatId: "g@g.us", isGroup: true, senderName: "A", buffer: Buffer.from("x"), mimeType: "image/jpeg", hasExplicitCommand, messageId: "m1", skipDepositTracking: true },
      { sendText, reportReadFailure, recordExtraction: vi.fn(), markInbound: vi.fn() } as never
    );
    expect(sendText).not.toHaveBeenCalled();
    expect(reportReadFailure).toHaveBeenCalledWith("picture", "A", "Every AI provider failed");
  });
});

describe("X on a picture with nothing to read", () => {
  it("stays silent (TDIS, 2026-12-22)", async () => {
    const sendText = await run(true);
    expect(sendText).not.toHaveBeenCalled();
  });
  it("stays silent on an ordinary group picture", async () => {
    const sendText = await run(false);
    expect(sendText).not.toHaveBeenCalled();
  });
});
