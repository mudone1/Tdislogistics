import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Skyline unit tests (the rest of the TDIS app uses Jest).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/skyline/**/*.test.ts"], environment: "node" },
});
