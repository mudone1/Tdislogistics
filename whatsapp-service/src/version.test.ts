import { describe, it, expect } from "vitest";
import { BOT_UPDATED, BOT_VERSION, isVersionCommand, versionReply } from "./version";

describe("version", () => {
  it("answers only the word itself", () => {
    for (const t of ["version", "Version", " bot version? ", "@2348012345678 version"]) expect(isVersionCommand(t)).toBe(true);
    for (const t of ["", "versions", "which version is the ticket", "version 2"]) expect(isVersionCommand(t)).toBe(false);
  });
  it("gives the number and a real date", () => {
    expect(BOT_VERSION).toMatch(/^\d+\.\d+$/);
    expect(BOT_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(versionReply()).toContain(`version ${BOT_VERSION}`);
    expect(versionReply()).toMatch(/Updated \d{1,2} [A-Z][a-z]+ \d{4}$/);
  });
});
