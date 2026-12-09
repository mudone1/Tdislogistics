import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// TDIS flight search (/flights) unit tests (the rest of the TDIS app uses Jest).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/flights/**/*.test.ts"], environment: "node" },
});
