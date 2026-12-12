import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// WhatsApp monitoring / ops-dashboard unit tests (main app + whatsapp-service).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["src/modules/whatsapp-ops/**/*.test.ts", "whatsapp-service/src/monitoring/**/*.test.ts", "whatsapp-service/src/bookingDesk.test.ts", "whatsapp-service/src/searchOnlyQ.test.ts"],
    environment: "node",
  },
});
