import { describe, it, expect, vi } from "vitest";
import { deleteBotMessage, isDeleteCommand } from "./deleteCommand";

describe("D replying to a bot message", () => {
  it("only a bare D, and only as a reply", () => {
    for (const t of ["D", "d", " d ", "D.", "@2348012345678 D"]) expect(isDeleteCommand(t, "A1")).toBe(true);
    for (const t of ["", "Done", "D united", "dd", "delete"]) expect(isDeleteCommand(t, "A1")).toBe(false);
    expect(isDeleteCommand("D", null)).toBe(false);
  });
  it("deletes its own message and leaves anyone else's", async () => {
    const remove = vi.fn(async () => {});
    const sentByBot = async (_c: string, id: string) => id === "OURS";
    expect(await deleteBotMessage("g@g.us", "OURS", { sentByBot, remove })).toBe("deleted");
    expect(remove).toHaveBeenCalledWith("g@g.us", "OURS");
    expect(await deleteBotMessage("g@g.us", "THEIRS", { sentByBot, remove })).toBe("not_ours");
    expect(remove).toHaveBeenCalledTimes(1);
  });
  it("a failed delete doesn't break the bot", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect(await deleteBotMessage("g@g.us", "A", { sentByBot: async () => true, remove: async () => { throw new Error("offline"); } })).toBe("failed");
  });
});
