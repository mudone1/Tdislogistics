import { describe, expect, it } from "vitest";
import { checkLogoFile, fitSize, MAX_LOGO_BYTES , smallestDataUrl } from "./logo";

describe("logo upload checks", () => {
  it("accepts PNG, JPG and SVG", () => {
    expect(checkLogoFile({ type: "image/png", size: 1000, name: "a.png" })).toBeNull();
    expect(checkLogoFile({ type: "image/jpeg", size: 1000, name: "a.jpeg" })).toBeNull();
    expect(checkLogoFile({ type: "image/svg+xml", size: 1000, name: "a.svg" })).toBeNull();
    expect(checkLogoFile({ type: "", size: 1000, name: "logo.JPG" })).toBeNull();
  });
  it("refuses other files, empty files and files over 5 MB", () => {
    expect(checkLogoFile({ type: "application/pdf", size: 1000, name: "a.pdf" })).toMatch(/PNG, JPG or SVG/);
    expect(checkLogoFile({ type: "image/png", size: MAX_LOGO_BYTES + 1, name: "a.png" })).toMatch(/5 MB/);
    expect(checkLogoFile({ type: "image/png", size: 0, name: "a.png" })).toMatch(/empty/);
  });
  it("keeps proportions and never enlarges", () => {
    expect(fitSize(2000, 500)).toEqual({ width: 760, height: 190 });
    expect(fitSize(400, 1600)).toEqual({ width: 80, height: 320 });
    expect(fitSize(300, 100)).toEqual({ width: 300, height: 100 });
  });
});

describe("smallestDataUrl", () => {
  it("keeps the shorter image and ignores anything that isn't an image data URL", () => {
    const png = "data:image/png;base64," + "A".repeat(100);
    const webp = "data:image/webp;base64," + "A".repeat(40);
    expect(smallestDataUrl([png, webp])).toBe(webp);
    expect(smallestDataUrl([png, "data:,"])).toBe(png);
  });
});
